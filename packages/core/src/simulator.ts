// Simulator — ties the deterministic core together (§4.2).
//
// Owns the clock, RNG, scheduler, network, and nodes. Exposes a per-node SimEnv
// for dependency injection into user code, runs the scheduler while checking
// safety invariants after every step, and returns a Trace.

import { VirtualClock } from "./clock.js";
import { Rng } from "./random.js";
import { Scheduler, type SchedulerRunResult } from "./scheduler.js";
import { createEnv, type SimEnv, type SimNet } from "./env.js";
import {
  BasicNetwork,
  PartitionManager,
  DEFAULT_NETWORK,
  type NetworkConfig,
  type NetworkFactory,
  type SimNetworkLike,
  type NetworkContext,
  type DeliverFn,
} from "./network.js";
import { TraceLogger, type Trace } from "./trace.js";
import {
  type Invariant,
  type WorldView,
  checkInvariant,
  InvariantViolated,
} from "./invariants.js";
import { evaluateStepChaos } from "./chaos.js";

export interface ChaosConfig {
  partitionProb?: number; // chance per step to start a partition
  crashProb?: number; // chance per step to crash a live node
  restartProb?: number; // chance per step to restart a crashed node
  maxPartitionMs?: number;
  /** Never have more than this fraction of nodes crashed at once (0..1), so the
   * system keeps churning and restart has something to bring back. */
  maxCrashFraction?: number;
}

export interface SimulatorOptions {
  seed: bigint | number;
  nodes: number | string[];
  /**
   * BasicNetwork uses latency only. An injected factory receives the full
   * config, including any enabled network faults.
   */
  network?: Partial<NetworkConfig>;
  /**
   * Inject a custom network (e.g. @sx4im/chronos-net's fault-injecting SimNetwork).
   * Without it the Simulator uses core's dependency-free BasicNetwork. This is
   * the one-way seam that keeps core free of any runtime dep on @sx4im/chronos-net.
   */
  netFactory?: NetworkFactory;
  chaos?: ChaosConfig;
  maxSteps?: number;
  /** Optional harness budget check. Throw to stop before consuming the next live event. */
  beforeStep?: () => void;
}

export interface SimNode {
  id: string;
  env: SimEnv;
}

export interface RunOptions {
  maxSteps?: number;
}

export type RunResult =
  | { status: "ok"; trace: Trace }
  /** The step budget was exhausted while events were still pending: the run was
   *  truncated, so end-of-run conclusions ("system settled", liveness holds)
   *  were NOT drawn. `pending` excludes canceled events. */
  | { status: "timeout"; trace: Trace; steps: number; pending: number }
  | { status: "violation"; trace: Trace; invariant: string; detail: string };

export class Simulator {
  readonly clock: VirtualClock;
  readonly rng: Rng;
  readonly scheduler: Scheduler;
  readonly net: SimNetworkLike;
  readonly partitions: PartitionManager;
  readonly trace: TraceLogger;
  readonly nodes: SimNode[];
  readonly networkConfig: NetworkConfig;
  readonly chaosConfig: Required<ChaosConfig>;
  readonly seed: bigint;
  readonly maxSteps: number;

  private invariants: Invariant[] = [];
  private receivers = new Map<string, (from: string, payload: unknown) => unknown>();
  private crashed = new Set<string>();

  constructor(opts: SimulatorOptions) {
    this.seed = BigInt(opts.seed);
    this.clock = new VirtualClock();
    this.rng = new Rng(this.seed);
    this.scheduler = new Scheduler(this.clock, this.rng, opts.beforeStep);
    this.trace = new TraceLogger();
    this.partitions = new PartitionManager();
    this.networkConfig = copyNetwork({ ...DEFAULT_NETWORK, ...opts.network });
    this.chaosConfig = {
      partitionProb: opts.chaos?.partitionProb ?? 0,
      crashProb: opts.chaos?.crashProb ?? 0,
      restartProb: opts.chaos?.restartProb ?? 0,
      maxPartitionMs: opts.chaos?.maxPartitionMs ?? 200,
      maxCrashFraction: opts.chaos?.maxCrashFraction ?? 0.5,
    };
    this.maxSteps = opts.maxSteps ?? 100_000;

    const ids = Array.isArray(opts.nodes) ? opts.nodes : makeIds(opts.nodes);
    this.nodes = ids.map((id) => {
      const net: SimNet = {
        send: (to, payload) => this.net.send(id, to, payload),
        onReceive: (handler) => this.receivers.set(id, handler),
      };
      return {
        id,
        env: createEnv({
          scheduler: this.scheduler,
          clock: this.clock,
          rng: this.rng,
          nodeId: id,
          net,
        }),
      };
    });

    // Wire the network. The default BasicNetwork is dependency-free (deterministic
    // latency, no faults); a `netFactory` injects @sx4im/chronos-net's fault network
    // without core taking a runtime dependency on it (this seam breaks the
    // net→core←net cycle).
    const deliver: DeliverFn = (m) => this.receivers.get(m.to)?.(m.from, m.payload);
    const isDown = (nodeId: string) => this.crashed.has(nodeId);
    const ctx: NetworkContext = {
      scheduler: this.scheduler,
      clock: this.clock,
      rng: this.rng,
      partitions: this.partitions,
      trace: this.trace,
      deliver,
      isDown,
      config: this.networkConfig,
    };
    this.net = opts.netFactory
      ? opts.netFactory(ctx)
      : new BasicNetwork({ ...ctx, config: this.networkConfig });
  }

  addInvariant(inv: Invariant): this {
    this.invariants.push(inv);
    return this;
  }

  get hasLivenessInvariants(): boolean {
    return this.invariants.some((inv) => inv.kind === "liveness");
  }

  /** The world view passed to invariant checks. */
  public getWorld(): WorldView {
    return {
      time: this.clock.now(),
      nodeIds: this.nodes.map((n) => n.id),
      crashedNodes: [...this.crashed],
    };
  }

  /** Manual chaos controls (deterministic, for targeted tests). */
  crash(nodeId: string): void {
    if (this.crashed.has(nodeId)) return;
    this.crashed.add(nodeId);
    this.scheduler.cancelNode(nodeId);
    this.trace.append(this.clock.now(), { kind: "crash", nodeId });
  }

  restart(nodeId: string): void {
    if (!this.crashed.has(nodeId)) return;
    this.crashed.delete(nodeId);
    this.trace.append(this.clock.now(), { kind: "restart", nodeId });
  }

  partition(groups: string[][], durationMs?: number): void {
    const start = this.clock.now();
    const end = start + (durationMs ?? this.chaosConfig.maxPartitionMs);
    this.partitions.partition(groups, start, end);
    this.trace.append(start, { kind: "partition", groups, healAt: end });
  }

  heal(): void {
    this.partitions.clear();
  }

  /** Run until the queue drains, an invariant breaks, or maxSteps is hit. */
  async run(opts: RunOptions = {}): Promise<RunResult> {
    try {
      const outcome = await this.drain(opts.maxSteps ?? this.maxSteps);
      if (!outcome.completed) {
        return {
          status: "timeout",
          trace: this.snapshot("timeout"),
          steps: outcome.steps,
          pending: this.scheduler.pendingCount(),
        };
      }
      for (const inv of this.invariants) {
        if (inv.kind === "liveness") checkInvariant(inv, this.getWorld());
      }
      return { status: "ok", trace: this.snapshot("ok") };
    } catch (e) {
      if (e instanceof InvariantViolated) {
        this.recordViolation(e);
        return {
          status: "violation",
          trace: this.snapshot("violation"),
          invariant: e.invariant,
          detail: e.detail,
        };
      }
      throw e;
    }
  }

  /** Drain a phase with the same chaos and safety checks as run(). A failed
   *  safety check aborts the scenario. Liveness belongs to the final run(). */
  async settle(): Promise<SchedulerRunResult> {
    try {
      return await this.drain(this.maxSteps);
    } catch (error) {
      if (error instanceof InvariantViolated) this.recordViolation(error);
      throw error;
    }
  }

  private drain(maxSteps: number): Promise<SchedulerRunResult> {
    return this.scheduler.run({
      maxSteps,
      onStep: () => {
        this.partitions.gc(this.clock.now());
        this.maybeChaos();
      },
      onStepEnd: () => {
        for (const inv of this.invariants) {
          if (inv.kind !== "liveness") checkInvariant(inv, this.getWorld());
        }
      },
    });
  }

  private recordViolation(error: InvariantViolated): void {
    const now = this.clock.now();
    // An inline expectInvariant can log the violation before throwing it.
    const last = this.trace.events.at(-1);
    if (last?.kind === "invariant-violation" && last.t === now &&
        last.name === error.invariant && last.detail === error.detail) return;
    this.trace.append(now, {
      kind: "invariant-violation", name: error.invariant, detail: error.detail,
    });
  }

  private maybeChaos(): void {
    const { partitionProb, crashProb, restartProb } = this.chaosConfig;
    if (!partitionProb && !crashProb && !restartProb) return;
    evaluateStepChaos({
      rng: this.rng,
      chaosConfig: this.chaosConfig,
      nodeIds: this.ids(),
      crashedNodes: this.crashed,
      partition: (groups) => this.partition(groups),
      crash: (nodeId) => this.crash(nodeId),
      restart: (nodeId) => this.restart(nodeId),
    });
  }

  private ids(): string[] {
    return this.nodes.map((n) => n.id);
  }

  /** Effective settings, including an injected network's own configuration. */
  configSnapshot(): { network: NetworkConfig; chaos: Required<ChaosConfig> } {
    const network = this.net.getConfig?.() ?? this.networkConfig;
    return { network: copyNetwork(network), chaos: { ...this.chaosConfig } };
  }

  private snapshot(result: Trace["result"]): Trace {
    return this.trace.toTrace(String(this.seed), this.configSnapshot(), this.ids(), result);
  }
}

function copyNetwork(config: NetworkConfig): NetworkConfig {
  const copy = { ...config };
  if (copy.burstDrop) copy.burstDrop = { ...copy.burstDrop };
  return copy;
}

function makeIds(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `node-${i}`);
}
