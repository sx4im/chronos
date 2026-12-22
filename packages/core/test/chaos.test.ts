// Chaos engine (§3.7) — the Simulator's per-step probabilistic fault driver.
//
// Each scheduler step it draws from the RNG to start partitions and crash/
// restart live nodes within configured bounds, logging each as a trace event.
// This test pins the engine's determinism, the bound on concurrent crashes, and
// the no-chaos baseline.

import { describe, it, expect } from "vitest";
import { Simulator, type ChaosConfig } from "../src/simulator.js";

// Schedule many small wakes so the scheduler takes many steps — each step fires
// maybeChaos. Returns the Simulator ready to `run()` (which yields the trace).
function churn(seed: bigint, chaos?: ChaosConfig): Simulator {
  const sim = new Simulator({
    seed,
    nodes: 4,
    ...(chaos !== undefined ? { chaos } : {}),
    maxSteps: 20_000,
  });
  for (let t = 0; t < 200; t++) {
    sim.scheduler.schedule(t, () => {}, { kind: "wake", nodeId: `node-${t % 4}` });
  }
  return sim;
}

const CHAOS: ChaosConfig = {
  partitionProb: 0.05,
  crashProb: 0.2,
  restartProb: 0.05,
  maxPartitionMs: 50,
  maxCrashFraction: 0.5,
};

describe("chaos engine", () => {
  it("with no chaos, the trace records no fault events", async () => {
    const r = await churn(7n, undefined).run();
    expect(r.status).toBe("ok");
    const kinds = new Set(r.trace.events.map((e) => e.kind));
    expect(kinds.has("crash")).toBe(false);
    expect(kinds.has("restart")).toBe(false);
    expect(kinds.has("partition")).toBe(false);
  });

  it("injects partition/crash/restart and is deterministic per seed", async () => {
    const r1 = await churn(42n, CHAOS).run();
    const r2 = await churn(42n, CHAOS).run();
    expect(r1.status).toBe("ok");
    expect(r2.trace).toEqual(r1.trace); // identical trace => reproducible faults
    const kinds = new Set(r1.trace.events.map((e) => e.kind));
    expect(kinds.has("crash")).toBe(true);
    expect(kinds.has("restart")).toBe(true);
    expect(kinds.has("partition")).toBe(true);
  });

  it("keeps repeated splits compact without losing any trace events", async () => {
    const sim = new Simulator({
      seed: 9n,
      nodes: ["a", "b"],
      chaos: { partitionProb: 1, maxPartitionMs: 10 },
    });
    for (let t = 0; t < 8; t++) sim.scheduler.schedule(t, () => {});
    const { trace } = await sim.run();
    expect(trace.events.filter((e) => e.kind === "partition")).toHaveLength(8);
    const partitions = sim.partitions;
    // Two possible shuffle orders, each needing at most one live window.
    expect([...partitions["active"].values()].flat().length).toBeLessThanOrEqual(2);
    partitions.gc(10);
    expect(partitions.isBlocked("a", "b", 16)).toBe(true);
    expect(partitions.isBlocked("a", "b", 17)).toBe(false);
    partitions.gc(17);
    expect(partitions["active"].size).toBe(0);
  });

  it("preserves gaps, independent splits, and the original order of trace groups", () => {
    const sim = new Simulator({ seed: 9n, nodes: ["a", "b", "c"] });
    sim.partition([["b", "a"], ["c"]], 5);
    const p = sim.partitions;
    p.partition([["a", "b"], ["c"]], 2, 8);
    const future = [["a", "b"], ["c"]];
    p.partition(future, 10, 20);
    future[0]!.pop(); // Caller reuse must not change the saved split.
    p.partition([["a"], ["b"]], 2, 4);
    expect(sim.trace.events[0]).toMatchObject({ groups: [["b", "a"], ["c"]] });
    expect(p.isBlocked("a", "b", 3)).toBe(true);
    p.gc(4);
    expect(p.isBlocked("a", "b", 4)).toBe(false);
    expect(p.isBlocked("a", "c", 7)).toBe(true);
    p.gc(8);
    expect(p.isBlocked("a", "c", 8)).toBe(false);
    expect(p.isBlocked("b", "c", 10)).toBe(true);
    p.clear();
    expect(p.isBlocked("a", "c", 10)).toBe(false);
  });

  it("never crashes more than maxCrashFraction of nodes at once", async () => {
    const limit = Math.floor((CHAOS.maxCrashFraction ?? 0.5) * 4); // 0.5*4 = 2
    let maxDown = 0;
    for (let s = 0n; s < 12n; s++) {
      const r = await churn(s, { ...CHAOS, crashProb: 0.3 }).run();
      let down = 0;
      for (const e of r.trace.events) {
        if (e.kind === "crash") {
          down++;
          maxDown = Math.max(maxDown, down);
        } else if (e.kind === "restart") {
          down--;
        }
      }
    }
    expect(maxDown).toBeGreaterThanOrEqual(1); // the engine actually fired
    expect(maxDown).toBeLessThanOrEqual(limit); // and stayed within bounds
  });
});
