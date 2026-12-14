// Distributed-lock harness: network and chaos configs, the safety invariants,
// and the shared simTest body. Kept apart from lock.ts so the lock itself stays
// a pure `env`-only module.

import type { NetworkContext, NetworkFactory, SimNetworkLike, Simulator } from "@sx4im/chronos-core";
import { SimNetwork } from "@sx4im/chronos-net";
import type { SimTestBody } from "@sx4im/chronos-vitest";
import { expectInvariant } from "@sx4im/chronos-vitest";
import { LockClient, LockCoordinator, type LockClientOptions, type LockMessage } from "./lock.js";

export const RESOURCE = "orders-migration";
export const LOCK_TTL = 60;
export const LOCK_MAX_STEPS = 5_000;

export const LOCK_CLIENT_OPTIONS: LockClientOptions = {
  resource: RESOURCE,
  ttl: LOCK_TTL,
  holdMs: 80,
  rounds: 2,
  maxAttempts: 120,
};

// Latency 1–20 virtual ms with 5% drops and 3% duplicates. Drops make renewals
// go missing; duplicates replay GRANTED / RENEW / RELEASE messages.
export const lockNetFactory: NetworkFactory = (ctx: NetworkContext) =>
  new SimNetwork({
    ...ctx,
    config: { minLatency: 1, maxLatency: 20, dropProb: 0.05, dupProb: 0.03 },
  });

// Partitions that outlast the TTL (up to 200 virtual ms against a 60 ms lease)
// and crashes of clients or the coordinator, so leases really do expire while
// their holder is cut off.
export const lockChaos = {
  partitionProb: 0.04,
  crashProb: 0.03,
  restartProb: 0.1,
  maxPartitionMs: 200,
  maxCrashFraction: 0.5,
} as const;

/**
 * Wraps another network and holds every RENEW back by `delayMs` before handing
 * it on, so a renewal reaches the coordinator after the lease has expired.
 */
export function delayRenewals(inner: NetworkFactory, delayMs: number): NetworkFactory {
  return (ctx: NetworkContext): SimNetworkLike => {
    const net = inner(ctx);
    return {
      send(from: string, to: string, payload: unknown): void {
        if ((payload as LockMessage | undefined)?.type === "RENEW") {
          ctx.scheduler.schedule(ctx.clock.now() + delayMs, () => net.send(from, to, payload), {
            kind: "timer",
            nodeId: from,
            summary: "delayed RENEW",
          });
          return;
        }
        net.send(from, to, payload);
      },
    };
  };
}

export interface LockWorld {
  coordinator: LockCoordinator;
  clients: LockClient[];
}

/** Node 0 is the coordinator; every other node is a client competing for RESOURCE. */
export function buildLock(sim: Simulator, overrides: Partial<LockClientOptions> = {}): LockWorld {
  const [coordNode, ...clientNodes] = sim.nodes;
  if (coordNode === undefined) throw new Error("distributed-lock needs at least one node");
  const coordinator = new LockCoordinator(coordNode.env);
  const clients = clientNodes.map(
    (n) => new LockClient(n.env, coordNode.id, { ...LOCK_CLIENT_OPTIONS, ...overrides }),
  );
  return { coordinator, clients };
}

/**
 * Mutual exclusion: at most one client believes it holds an unexpired lease at
 * any virtual instant. Crashed clients are included on purpose: a frozen client
 * still holds whatever it believed, and its belief must lapse on its own.
 */
export function mutualExclusionHolds(clients: LockClient[], now: number): boolean {
  const holders = clients.filter((c) => c.holds(now));
  if (holders.length > 1) {
    const who = holders
      .map((c) => `${c.env.nodeId}(lease ${c.lease?.leaseId}, until ${c.lease?.deadline})`)
      .join(", ");
    throw new Error(`${holders.length} clients hold the lock at t=${now}: ${who}`);
  }
  return true;
}

/** The coordinator never issues a lease before the previous one ended or expired. */
export function grantsNeverOverlap(coordinator: LockCoordinator): boolean {
  const grants = coordinator.grants;
  for (let i = 1; i < grants.length; i++) {
    const prev = grants[i - 1]!;
    const next = grants[i]!;
    const prevEnd = prev.endedAt ?? prev.expiresAt;
    if (next.grantedAt < prevEnd) {
      throw new Error(
        `lease ${next.leaseId} (${next.holder}) granted at t=${next.grantedAt} while lease ` +
          `${prev.leaseId} (${prev.holder}) was live until t=${prevEnd}`,
      );
    }
    if (next.leaseId <= prev.leaseId) {
      throw new Error(`fencing token went backwards: ${prev.leaseId} -> ${next.leaseId}`);
    }
  }
  return true;
}

/** Register both invariants in the per-step (1-arg) form. */
export function registerLockInvariants(world: LockWorld): void {
  expectInvariant("lock: at most one client holds an unexpired lease", (w) =>
    mutualExclusionHolds(world.clients, w.time),
  );
  expectInvariant("lock: coordinator leases never overlap", (_w) =>
    grantsNeverOverlap(world.coordinator),
  );
}

export function makeLockBody(overrides: Partial<LockClientOptions> = {}): SimTestBody {
  return (sim) => {
    const world = buildLock(sim, overrides);
    registerLockInvariants(world);
    for (const c of world.clients) c.start();
  };
}

export const lockSafetyBody: SimTestBody = makeLockBody();
