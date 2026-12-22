// @sx4im/chronos-net — fault-injection network tests (Phase 3.1).
//
// Proves fault behavior and deterministic replay per seed. The fault-injecting
// SimNetwork is injected into core's Simulator via `netFactory`; core itself
// never imports this package, so the dependency graph stays acyclic
// (net → core).

import { describe, it, expect } from "vitest";
import { Simulator, type Trace, type NetworkConfig } from "@sx4im/chronos-core";
import { SimNetwork, simNetwork } from "@sx4im/chronos-net";

/** Build a Simulator whose network is @sx4im/chronos-net's fault-injecting SimNetwork. */
function simWithFaults(
  seed: bigint,
  nodes: string[],
  config: NetworkConfig,
  onReceive?: (from: string, payload: unknown, to: string) => void,
): Simulator {
  const sim = new Simulator({
    seed,
    nodes,
    netFactory: (ctx) => new SimNetwork({ ...ctx, config }),
    maxSteps: 10_000,
  });
  for (const n of sim.nodes) {
    n.env.net.onReceive((from, payload) => onReceive?.(from, payload, n.id));
  }
  return sim;
}

describe("@sx4im/chronos-net SimNetwork", () => {
  it("tracks good and bad states separately per directed link, even with overlapping IDs", async () => {
    const burstDrop = { p: 1, r: 1 };
    const sim = new Simulator({
      seed: 1, nodes: ["a", "b->c", "a->b", "c"], netFactory: simNetwork, network: { burstDrop },
    });
    burstDrop.p = 0;
    const links = [["a", "b->c"], ["b->c", "a"], ["a->b", "c"], ["a", "c"]] as const;
    for (const i of [0, 1]) {
      for (const [from, to] of links) sim.net.send(from, to, i);
    }
    const { trace } = await sim.run();
    expect(trace.events.filter(e => e.kind === "send").map(e => e.summary)).toEqual([
      ...links.map(() => "dropped by burst 0"),
      ...links.map(() => "1"),
    ]);
    expect(trace.events.filter(e => e.kind === "deliver")).toHaveLength(links.length);
  });

  it("uses lossProbBad in a burst and dropProb after recovery", async () => {
    const sim = new Simulator({
      seed: 1, nodes: ["a", "b"], netFactory: simNetwork,
      network: { dropProb: 1, burstDrop: { p: 1, r: 1, lossProbBad: 0 } },
    });
    sim.net.send("a", "b", 0);
    sim.net.send("a", "b", 1);
    const { trace } = await sim.run();
    expect(trace.events.filter(e => e.kind === "deliver").map(e => e.summary)).toEqual(["0"]);
  });

  it("clusters drops more than independent loss at the same expected rate", async () => {
    const run = async (network: Partial<NetworkConfig>) => {
      const sim = new Simulator({ seed: 42, nodes: ["a", "b"], netFactory: simNetwork, network });
      for (let i = 0; i < 512; i++) sim.net.send("a", "b", i);
      const { trace } = await sim.run();
      const lost = trace.events.filter(e => e.kind === "send").map(e => e.summary.startsWith("dropped "));
      const adjacent = lost.filter((drop, i) => drop && lost[i - 1]).length;
      return { trace, clustered: adjacent / lost.filter(Boolean).length };
    };
    const network = { burstDrop: { p: 0.05, r: 0.05 } };
    const burst = await run(network);
    expect((await run(network)).trace).toEqual(burst.trace);
    expect(burst.clustered).toBeGreaterThan(0.85);
    expect((await run({ dropProb: 0.5 })).clustered).toBeLessThan(0.65);
  });

  it("corrupts before duplication and isolates both copies from each other and the sender", async () => {
    const sim = new Simulator({
      seed: 7, nodes: ["a", "b"], netFactory: simNetwork, network: { corruptProb: 1, dupProb: 1 },
    });
    const message = { n: 1 };
    const seen: number[] = [];
    sim.nodes[1]!.env.net.onReceive((_, copy) => {
      expect(copy).toEqual({ corrupted: true, payload: { n: 1 } });
      seen.push((copy as { payload: typeof message }).payload.n++);
    });
    sim.net.send("a", "b", message);
    message.n = 9;
    const { trace } = await sim.run();
    expect(seen).toEqual([1, 1]);
    expect(message.n).toBe(9);
    expect(trace.events.map(e => e.kind)).toEqual(["send", "deliver", "deliver"]);
    for (const e of trace.events) expect(e).toMatchObject({ corrupted: true, summary: 'corrupted {"n":1}' });
  });

  it("does not consume a draw or mark messages for corruptProb=0", async () => {
    const run = async (options: Partial<NetworkConfig>) => {
      const network = { dropProb: 0.2, dupProb: 0.2, ...options };
      const sim = new Simulator({ seed: 42, nodes: ["a", "b"], netFactory: simNetwork, network });
      for (let i = 0; i < 10; i++) sim.net.send("a", "b", i);
      return { events: (await sim.run()).trace.events, next: sim.rng.nextFloat() };
    };
    expect(await run({ corruptProb: 0 })).toEqual(await run({}));
  });

  it("dropProb=1: every message is dropped and never delivered (across seeds)", async () => {
    for (const seed of [0n, 1n, 2n, 42n]) {
      const received: string[] = [];
      const sim = simWithFaults(
        seed,
        ["a", "b"],
        { minLatency: 1, maxLatency: 10, dropProb: 1, dupProb: 0 },
        (from, payload, to) => received.push(`${from}->${to}:${String(payload)}`),
      );
      const a = sim.nodes[0]!;
      sim.scheduler.schedule(0, () => a.env.net.send("b", "hi"), { kind: "kick", nodeId: "a" });
      sim.scheduler.schedule(5, () => a.env.net.send("b", "again"), { kind: "kick", nodeId: "a" });

      const r = await sim.run({ maxSteps: 10_000 });
      expect(r.status).toBe("ok");
      expect(received).toEqual([]);
      // Trace records the drops (summary prefixed "dropped "), never a delivery.
      const drops = r.trace.events.filter((e) => e.kind === "send" && (e.summary ?? "").startsWith("dropped"));
      expect(drops.length).toBe(2);
      expect(r.trace.events.some((e) => e.kind === "deliver")).toBe(false);
    }
  });

  it("partition blocks during [start,end) and heals after the window", async () => {
    const received: string[] = [];
    const sim = simWithFaults(
      7n,
      ["a", "b"],
      { minLatency: 1, maxLatency: 5, dropProb: 0, dupProb: 0 },
      (from, payload, to) => received.push(`${from}->${to}:${String(payload)}`),
    );
    const a = sim.nodes[0]!;

    // t=0: open a partition a|b for 100ms, then send — must be swallowed.
    sim.scheduler.schedule(0, () => {
      sim.partition([["a"], ["b"]], 100);
      a.env.net.send("b", "during");
    }, { kind: "kick", nodeId: "a" });
    // t=200: window [0,100) has closed — send must be delivered.
    sim.scheduler.schedule(200, () => {
      a.env.net.send("b", "after");
    }, { kind: "kick", nodeId: "a" });

    const r = await sim.run({ maxSteps: 10_000 });
    expect(r.status).toBe("ok");
    expect(received).toEqual(["a->b:after"]);
    // The partition opening is recorded; the "during" send left no delivery trace.
    expect(r.trace.events.some((e) => e.kind === "partition")).toBe(true);
  });

  it("dupProb=1: each send delivers exactly twice (across seeds)", async () => {
    for (const seed of [0n, 3n, 99n]) {
      const received: string[] = [];
      const sim = simWithFaults(
        seed,
        ["a", "b"],
        { minLatency: 1, maxLatency: 1, dropProb: 0, dupProb: 1 },
        (from, payload, to) => received.push(`${from}->${to}:${String(payload)}`),
      );
      const a = sim.nodes[0]!;
      sim.scheduler.schedule(0, () => a.env.net.send("b", "once"), { kind: "kick", nodeId: "a" });

      const r = await sim.run({ maxSteps: 10_000 });
      expect(r.status).toBe("ok");
      expect(received).toEqual(["a->b:once", "a->b:once"]);
      // One send traced, two deliveries traced.
      const sends = r.trace.events.filter((e) => e.kind === "send");
      const delivers = r.trace.events.filter((e) => e.kind === "deliver");
      expect(sends.length).toBe(1);
      expect(delivers.length).toBe(2);
    }
  });

  it("same seed reproduces an identical trace (deterministic faults)", async () => {
    async function runNet(seed: bigint): Promise<Trace> {
      const sim = new Simulator({
        seed,
        nodes: ["a", "b", "c"],
        netFactory: (ctx) =>
          new SimNetwork({ ...ctx, config: { minLatency: 1, maxLatency: 20, dropProb: 0.2, dupProb: 0.2 } }),
        maxSteps: 10_000,
      });
      for (const n of sim.nodes) n.env.net.onReceive(() => {});
      const a = sim.nodes[0]!;
      sim.scheduler.schedule(0, () => {
        a.env.net.send("b", "m1");
        a.env.net.send("c", "m2");
      }, { kind: "kick", nodeId: "a" });
      sim.scheduler.schedule(15, () => a.env.net.send("b", "m3"), { kind: "kick", nodeId: "a" });
      const r = await sim.run({ maxSteps: 10_000 });
      return r.trace;
    }

    for (const seed of [0n, 42n, 31337n]) {
      const t1 = await runNet(seed);
      const t2 = await runNet(seed);
      expect(t2).toEqual(t1);
    }
  });

  it("drops in-flight packet if partition starts while packet is in flight", async () => {
    const received: string[] = [];
    const sim = simWithFaults(
      1n,
      ["a", "b"],
      { minLatency: 50, maxLatency: 50, dropProb: 0, dupProb: 0 },
      (from, payload, to) => received.push(`${from}->${to}:${String(payload)}`),
    );
    const a = sim.nodes[0]!;

    // t=0: send packet with 50ms latency (scheduled for delivery at t=50)
    sim.scheduler.schedule(0, () => {
      a.env.net.send("b", "in-flight-msg");
    }, { kind: "kick", nodeId: "a" });

    // t=10: partition link a|b for 100ms (active over [10, 110))
    sim.scheduler.schedule(10, () => {
      sim.partition([["a"], ["b"]], 100);
    }, { kind: "kick", nodeId: "a" });

    const r = await sim.run({ maxSteps: 10_000 });
    expect(r.status).toBe("ok");
    // The message arrived at t=50 during the active partition, so it must be dropped!
    expect(received).toEqual([]);
    // Trace records the partition drop at delivery time
    const droppedDelivers = r.trace.events.filter(
      (e) => e.kind === "deliver" && (e.summary ?? "").includes("partition"),
    );
    expect(droppedDelivers.length).toBe(1);
  });

  it("minLatency>maxLatency (inverted config) is clamped, not a backwards-time crash", async () => {
    // A malformed NetworkConfig constructed directly (bypassing validateCapsule,
    // e.g. `new Simulator({ network: { minLatency: 50, maxLatency: 1 } })`) must
    // not schedule a delivery before the send — which would make
    // VirtualClock.advanceTo throw "time cannot go backwards" and abort the run.
    // sampleLatency clamps the inverted range to minLatency so the run stays
    // deterministic and crash-free. Regression guard for the defense-in-depth fix.
    const received: string[] = [];
    const sim = simWithFaults(
      11n,
      ["a", "b"],
      { minLatency: 50, maxLatency: 1, dropProb: 0, dupProb: 0 },
      (from, payload, to) => received.push(`${from}->${to}:${String(payload)}`),
    );
    const a = sim.nodes[0]!;
    sim.scheduler.schedule(0, () => a.env.net.send("b", "ok"), { kind: "kick", nodeId: "a" });

    // Must complete (status "ok") rather than throw on a negative/inverted latency.
    const r = await sim.run({ maxSteps: 10_000 });
    expect(r.status).toBe("ok");
    expect(received).toEqual(["a->b:ok"]);
    // Every delivery must have happened at-or-after its send (t=0).
    const delivers = r.trace.events.filter((e) => e.kind === "deliver");
    expect(delivers.length).toBe(1);
    expect(delivers[0]!.t).toBeGreaterThanOrEqual(0);
  });

  it("traces each delivery (including duplicates) before its handler's replies", async () => {
    const sim = new Simulator({
      seed: 2,
      nodes: ["a", "b"],
      netFactory: (ctx) =>
        new SimNetwork({ ...ctx, config: { minLatency: 1, maxLatency: 5, dropProb: 0, dupProb: 1 } }),
    });
    sim.nodes[1]!.env.net.onReceive((from, p) => {
      if (p === "ping") sim.nodes[1]!.env.net.send(from, "pong");
    });
    sim.nodes[0]!.env.net.send("b", "ping");
    await sim.run();
    const ev = sim.trace.events;
    const pingDelivers = ev.filter((e) => e.kind === "deliver" && e.summary === '"ping"');
    const pongSends = ev.filter((e) => e.kind === "send" && e.summary === '"pong"');
    expect(pingDelivers.length).toBe(2);
    expect(pongSends.length).toBe(2);
    pongSends.forEach((s, i) => expect(s.seq).toBeGreaterThan(pingDelivers[i]!.seq));
  });
});
