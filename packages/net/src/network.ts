// Simulated Network (§3.6) + fault injection (§3.7).
//
// `SimNetwork` lives in @sx4im/chronos-net (depends on @sx4im/chronos-core) so the fault
// layer can evolve without polluting the dep-free core. The Simulator injects
// it through its `netFactory` option; core's BasicNetwork is the default.
//
// Nodes never open real sockets. `send` schedules a `deliver` event at
// `now + latency`, where latency/drop/duplicate come from the shared RNG.
// Message reordering and faults emerge naturally and deterministically because
// delivery flows through the same (time, seq) heap.

import type { Scheduler, ScheduleMeta } from "@sx4im/chronos-core";
import type { VirtualClock } from "@sx4im/chronos-core";
import type { Rng } from "@sx4im/chronos-core";
import { TraceLogger, PartitionManager, DEFAULT_NETWORK, sampleLatency } from "@sx4im/chronos-core";
import type { Message, NetworkConfig, DeliverFn, NetworkFactory } from "@sx4im/chronos-core";

// Re-export so consumers can import the full net surface from "@sx4im/chronos-net".
export { PartitionManager, DEFAULT_NETWORK, sampleLatency };
export type { Message, NetworkConfig, DeliverFn, TraceLogger };

export interface SimNetworkOptions {
  scheduler: Scheduler;
  clock: VirtualClock;
  rng: Rng;
  config: NetworkConfig;
  partitions: PartitionManager;
  trace: TraceLogger;
  /** Routes a delivered message to the destination node's handler. */
  deliver: DeliverFn;
  /** Nodes whose inbox is currently "down" (crashed); messages to them are swallowed. */
  isDown?: (nodeId: string) => boolean;
}

/** Use as `netFactory: simNetwork` to apply the simulator's network config. */
export const simNetwork: NetworkFactory = (ctx) =>
  new SimNetwork({ ...ctx, config: ctx.config ?? DEFAULT_NETWORK });

export class SimNetwork {
  private readonly badLinks = new Set<string>();

  constructor(private o: SimNetworkOptions) {}

  getConfig(): NetworkConfig {
    return this.o.config;
  }

  private inBurst(from: string, to: string): boolean {
    const burst = this.o.config.burstDrop;
    if (!burst) return false;
    const link = JSON.stringify([from, to]);
    const bad = this.badLinks.has(link);
    if (!this.o.rng.chance(bad ? burst.r : burst.p)) return bad;
    if (bad) this.badLinks.delete(link);
    else this.badLinks.add(link);
    return !bad;
  }

  send(from: string, to: string, payload: unknown): void {
    const t = this.o.clock.now();

    // Partitioned → swallow silently (mimics a dropped link).
    if (this.o.partitions.isBlocked(from, to, t)) return;
    // Destination crashed → message is lost.
    if (this.o.isDown?.(to)) return;
    const { config, rng } = this.o;
    const bad = this.inBurst(from, to);
    if (rng.chance(bad ? config.burstDrop?.lossProbBad ?? 1 : config.dropProb)) {
      this.o.trace.append(t, {
        kind: "send",
        from,
        to,
        summary: `dropped ${bad ? "by burst " : ""}${TraceLogger.summarize(payload)}`,
      });
      return;
    }

    // chance(0) still consumes a draw. Keep old seeds unchanged when corruption is off.
    const corrupt = config.corruptProb && rng.chance(config.corruptProb);
    const summary = `${corrupt ? "corrupted " : ""}${TraceLogger.summarize(payload)}`;
    const message = { from, to, summary, ...(corrupt && { corrupted: true as const }) };
    this.o.trace.append(t, { kind: "send", ...message });

    const clonedPayload = structuredClone(corrupt ? { corrupted: true, payload } : payload);

    const latency = sampleLatency(rng, config.minLatency, config.maxLatency);
    const deliver = (copy: unknown) => () => {
      // Re-check at delivery time: a node may have crashed after the send.
      if (this.o.isDown?.(to)) return;
      const now = this.o.clock.now();
      if (this.o.partitions.isBlocked(from, to, now)) {
        this.o.trace.append(now, {
          kind: "deliver",
          ...message,
          summary: `dropped by partition ${summary}`,
        });
        return;
      }
      // Trace before the handler runs: anything it sends must follow its cause.
      this.o.trace.append(now, { kind: "deliver", ...message });
      return this.o.deliver({ from, to, payload: copy });
    };
    const meta: ScheduleMeta = { kind: "deliver", nodeId: to, from, to, summary };
    this.o.scheduler.schedule(t + latency, deliver(clonedPayload), meta);

    // Random duplicate: an independent second delivery at a fresh latency.
    if (rng.chance(config.dupProb)) {
      const extra = sampleLatency(rng, config.minLatency, config.maxLatency);
      // Create a separate clone for the duplicate delivery, preventing reference sharing between deliveries.
      this.o.scheduler.schedule(t + extra, deliver(structuredClone(clonedPayload)), meta);
    }
  }
}
