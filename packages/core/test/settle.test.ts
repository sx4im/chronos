import { describe, expect, it } from "vitest";
import { InvariantViolated, Simulator } from "../src/index.js";

describe("Simulator settlement", () => {
  it("uses identical fault decisions and safety checks in settle and run", async () => {
    async function scenario(method: "settle" | "run") {
      const sim = new Simulator({
        seed: 17,
        nodes: 3,
        chaos: { partitionProb: 1, crashProb: 0.4, restartProb: 0.6 },
      });
      const checked: number[] = [];
      sim.addInvariant({
        name: "sample",
        check: ({ time }) => {
          checked.push(time);
        },
      });
      for (let t = 0; t < 8; t++) sim.scheduler.schedule(t, () => {});
      await sim[method]();
      return { trace: sim.trace.events, checked, rng: sim.rng.getState() };
    }
    const settled = await scenario("settle");
    expect(settled).toEqual(await scenario("run"));
    expect(settled.checked).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(settled.trace.some((event) => event.kind === "partition")).toBe(true);
  });

  it("stops at the first transient safety violation even if a later step would heal it", async () => {
    const sim = new Simulator({ seed: 3, nodes: 1 });
    let safe = true;
    sim.addInvariant({ name: "always safe", check: () => safe });
    sim.nodes[0]!.env.setTimeout(() => {
      safe = false;
    }, 2);
    sim.nodes[0]!.env.setTimeout(() => {
      safe = true;
    }, 3);
    await expect(sim.settle()).rejects.toBeInstanceOf(InvariantViolated);
    expect(sim.clock.now()).toBe(2);
    expect(sim.scheduler.pendingCount()).toBe(1);
    expect(sim.trace.events.at(-1)).toMatchObject({
      kind: "invariant-violation",
      name: "always safe",
      t: 2,
    });
  });

  it.each(["run", "settle"] as const)(
    "records exactly one pre-logged failure during %s",
    async (method) => {
      const sim = new Simulator({ seed: 51, nodes: 1 });
      sim.nodes[0]!.env.setTimeout(() => {
        sim.trace.append(7, { kind: "invariant-violation", name: "test", detail: "failed" });
        throw new InvariantViolated("test", "failed");
      }, 7);
      if (method === "run") expect((await sim.run()).status).toBe("violation");
      else await expect(sim.settle()).rejects.toBeInstanceOf(InvariantViolated);
      expect(sim.trace.events.filter((event) => event.kind === "invariant-violation")).toHaveLength(
        1,
      );
    },
  );

  it("checks liveness at final completion, never between phases", async () => {
    const sim = new Simulator({ seed: 7, nodes: 1 });
    expect(sim.hasLivenessInvariants).toBe(false);
    let checked = 0;
    sim.addInvariant({
      name: "end",
      kind: "liveness",
      check: () => {
        checked++;
      },
    });
    expect(sim.hasLivenessInvariants).toBe(true);
    sim.scheduler.schedule(1, () => {});
    await sim.settle();
    expect(checked).toBe(0);
    await sim.run();
    expect(checked).toBe(1);
  });

  it("does not report a timeout when only canceled timers remain at the step limit", async () => {
    const sim = new Simulator({ seed: 1, nodes: 1, maxSteps: 1 });
    const env = sim.nodes[0]!.env;
    const timer = env.setTimeout(() => {
      throw new Error("canceled");
    }, 20);
    env.setTimeout(() => timer.cancel(), 2);
    sim.addInvariant({ kind: "liveness", name: "done", check: () => !sim.scheduler.hasPending() });
    expect((await sim.run()).status).toBe("ok");
    expect(sim.scheduler.pendingCount()).toBe(0);
    expect(sim.clock.now()).toBe(2);
  });

  it("counts only live timers and honors a zero step limit without advancing time", async () => {
    const sim = new Simulator({ seed: 1, nodes: 2, maxSteps: 0 });
    sim.nodes[0]!.env.setTimeout(() => {}, 1);
    sim.nodes[1]!.env.setTimeout(() => {}, 2);
    sim.crash("node-1");
    expect(sim.scheduler.pendingCount()).toBe(1);
    expect(await sim.run()).toMatchObject({ status: "timeout", pending: 1 });
    sim.crash("node-0");
    expect(sim.scheduler.hasPending()).toBe(false);
    expect(await sim.settle()).toEqual({ completed: true, steps: 0 });
    expect(sim.clock.now()).toBe(0);
  });

  it.each([NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    "rejects an invalid budget of %s before executing any work",
    async (maxSteps) => {
      const sim = new Simulator({ seed: 4, nodes: 1, maxSteps });
      sim.scheduler.schedule(9, () => {});
      await expect(sim.settle()).rejects.toThrow(RangeError);
      expect(sim.clock.now()).toBe(0);
      expect(sim.scheduler.pendingCount()).toBe(1);
    },
  );

  it("allows a harness to interrupt every drain before consuming a step", async () => {
    let budget = 1;
    const sim = new Simulator({
      seed: 4,
      nodes: 1,
      beforeStep: () => {
        if (budget-- <= 0) throw new Error("budget exhausted");
      },
    });
    sim.nodes[0]!.env.setTimeout(() => {}, 1).cancel();
    sim.scheduler.schedule(2, () => {});
    sim.scheduler.schedule(4, () => {});
    await expect(sim.settle()).rejects.toThrow("budget exhausted");
    await expect(sim.scheduler.run()).rejects.toThrow("budget exhausted");
    await expect(sim.run()).rejects.toThrow("budget exhausted");
    expect(sim.clock.now()).toBe(2);
    expect(sim.scheduler.pendingCount()).toBe(1);
    budget = 1;
    expect((await sim.run()).status).toBe("ok");
    expect(sim.clock.now()).toBe(4);
  });
});
