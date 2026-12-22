import { describe, expect, it } from "vitest";
import { InvariantViolated, Simulator } from "../src/index.js";
import capsule from "./fixtures/async-receiver.json";

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe("simulation handler failures", () => {
  it("reproduces a receiver violation after a virtual sleep, including its trace", async () => {
    for (const method of ["run", "settle"] as const) {
      const sim = new Simulator({
        seed: BigInt(capsule.seed),
        nodes: capsule.nodes,
        maxSteps: capsule.maxSteps,
        ...capsule.config,
      });
      const receiver = sim.nodes[1]!.env;
      receiver.net.onReceive(async () => {
        await receiver.sleep(3);
        throw new InvariantViolated("receiver ready", "delayed rejection");
      });
      sim.nodes[0]!.env.net.send(receiver.nodeId, "ping");
      if (method === "run") expect((await sim.run()).trace).toEqual(capsule.trace);
      else await expect(sim.settle()).rejects.toBeInstanceOf(InvariantViolated);
      expect(sim.trace.events).toEqual(capsule.trace.events);
    }
  });

  it.each(["safety", "liveness"] as const)(
    "rejects asynchronous %s invariants without leaking rejections",
    async (kind) => {
      for (const reject of [true, false]) {
        const sim = new Simulator({ seed: 1, nodes: 1 });
        sim.addInvariant({
          kind,
          name: "sync only",
          // @ts-expect-error JavaScript consumers can pass an async predicate at runtime.
          check: async () => {
            await Promise.resolve();
            if (reject) throw new Error("unexpected async predicate");
            return true;
          },
        });
        sim.scheduler.schedule(1, () => {});
        const result = await sim.run();
        expect(result).toMatchObject({
          status: "violation",
          invariant: "sync only",
          detail: expect.stringContaining("must be synchronous"),
        });
        expect(
          result.trace.events.filter((event) => event.kind === "invariant-violation"),
        ).toHaveLength(1);
      }
    },
  );

  for (const kind of ["timer", "deliver"] as const) {
    it.each(["sync", "async"])(
      "attributes %s " + kind + " errors to the originating node and time",
      async (mode) => {
        const sim = new Simulator({
          seed: 1,
          nodes: ["a", "b"],
          network: { minLatency: 2, maxLatency: 2 },
        });
        const receiver = sim.nodes[1]!.env;
        const error = new Error("handler failed");
        const handler =
          mode === "sync"
            ? () => {
                throw error;
              }
            : async () => {
                await receiver.sleep(3);
                await Promise.resolve();
                throw error;
              };
        if (kind === "timer") receiver.setTimeout(handler, 2);
        else {
          receiver.net.onReceive(handler);
          sim.nodes[0]!.env.net.send("b", { id: 1 });
        }
        await expect(sim.run()).rejects.toBe(error);
        expect(error).toMatchObject({
          chronosStep: { kind, nodeId: "b", time: 2, seq: 0, observedAt: mode === "sync" ? 2 : 5 },
        });
        expect(error.stack).toContain("on b (t=2");
      },
    );
  }

  it("reports every rejection released by the same step, in deterministic order", async () => {
    const sim = new Simulator({ seed: 4, nodes: ["a", "b"] });
    const { promise, release } = deferred();
    const first = new Error("first");
    const second = new Error("second");
    sim.nodes[0]!.env.setTimeout(async () => {
      await promise;
      throw first;
    }, 1);
    sim.nodes[1]!.env.setTimeout(async () => {
      await promise;
      throw second;
    }, 2);
    sim.scheduler.schedule(3, release);
    const failure = await sim.settle().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([first, second]);
    expect(first).toMatchObject({ chronosStep: { nodeId: "a", time: 1, observedAt: 3 } });
    expect(second).toMatchObject({ chronosStep: { nodeId: "b", time: 2, observedAt: 3 } });
    expect((await sim.run()).status).toBe("ok");
  });

  it("drains returned handlers released by the final safety hook", async () => {
    const sim = new Simulator({ seed: 1, nodes: 1 });
    const { promise, release } = deferred();
    sim.nodes[0]!.env.setTimeout(async () => {
      await promise;
      await Promise.resolve();
      throw new Error("final rejection");
    }, 5);
    await expect(sim.scheduler.run({ onStepEnd: release })).rejects.toThrow("final rejection");
  });

  it.each([false, true])(
    "observes rejections released between phases before advancing time (queued=%s)",
    async (queued) => {
      const sim = new Simulator({ seed: 1, nodes: ["a"] });
      const { promise, release } = deferred();
      sim.nodes[0]!.env.setTimeout(async () => {
        await promise;
        await Promise.resolve();
        throw new Error("between phases");
      }, 1);
      await sim.settle();
      if (queued) sim.scheduler.schedule(9, () => {});
      release();
      await expect(sim.run()).rejects.toMatchObject({
        message: "between phases",
        chronosStep: { time: 1, observedAt: 1, nodeId: "a" },
      });
      expect(sim.clock.now()).toBe(1);
      expect(sim.scheduler.hasPending()).toBe(queued);
    },
  );

  it("handles thenables with no catch method and preserves frozen errors", async () => {
    const sim = new Simulator({ seed: 1, nodes: 1 });
    const failure = Object.freeze(new Error("frozen rejection"));
    sim.nodes[0]!.env.setTimeout(
      () => ({
        then(_resolve: unknown, reject: (error: Error) => void) {
          reject(failure);
        },
      }),
      1,
    );
    await expect(sim.settle()).rejects.toBe(failure);
  });

  it("does not wait forever on a crashed node's canceled wake", async () => {
    const sim = new Simulator({ seed: 2, nodes: ["a"] });
    const env = sim.nodes[0]!.env;
    env.setTimeout(async () => {
      await env.sleep(3);
      throw new Error("canceled");
    }, 1);
    sim.scheduler.schedule(2, () => sim.crash("a"));
    expect((await sim.run()).status).toBe("ok");
    expect(sim.clock.now()).toBe(2);
  });
});
