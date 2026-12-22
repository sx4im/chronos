import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NetworkFactory } from "@sx4im/chronos-core";
import { SimNetwork, simNetwork } from "@sx4im/chronos-net";
import {
  buildSimulator,
  executeScenario,
  expectInvariant,
  InvalidCapsule,
  readCapsule,
  replayCapsule,
  resolveSeeds,
  runSimTest,
  shrinkCapsule,
  type SimTestBody,
  validateCapsule,
} from "../src/index.js";
import { assertSimTest } from "../src/simTest.js";

const fixture = fileURLToPath(new URL("./fixtures/flush-9.json", import.meta.url));
const networkFixture = fileURLToPath(new URL("./fixtures/network-4.json", import.meta.url));
const scheduled: SimTestBody = (sim) => {
  sim.scheduler.schedule(3, () => expectInvariant("scheduled", () => false));
};
const timed: SimTestBody = (sim) => {
  sim.scheduler.schedule(1, () => {});
  sim.scheduler.schedule(2, () => {});
};
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chronos-engine-"));
  vi.stubEnv("CHRONOS_DIR", dir);
  vi.stubEnv("CHRONOS_SEED", undefined);
  vi.stubEnv("CHRONOS_MAX_SEEDS", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("seed selection and replay hints", () => {
  it.each([0, -1, NaN, Infinity, 0.5, 1_000_001])("rejects invalid counts (%s)", (seeds) => {
    expect(() => resolveSeeds({ seeds, nodes: 1 })).toThrow(/seeds must/);
  });

  it("rejects empty sweeps and seeds that cannot round-trip in a capsule", () => {
    expect(() => resolveSeeds({ seeds: [], nodes: 1 })).toThrow(/at least one/);
    expect(() => resolveSeeds({ seeds: [10n ** 100n], nodes: 1 })).toThrow(/100 digits/);
    vi.stubEnv("CHRONOS_SEED", "1".repeat(101));
    expect(() => resolveSeeds({ seeds: 1, nodes: 1 })).toThrow(/CHRONOS_SEED/);
  });

  it("applies a CI prefix before allocating and keeps the forced seed highest priority", () => {
    vi.stubEnv("CHRONOS_MAX_SEEDS", "2");
    expect(resolveSeeds({ seeds: 1_000_001, nodes: 1 })).toEqual([0n, 1n]);
    vi.stubEnv("CHRONOS_SEED", "-4");
    expect(resolveSeeds({ seeds: 0, nodes: 1 })).toEqual([-4n]);
  });

  it("uses the configured output directory and suggests an executable Vitest rerun", async () => {
    await expect(assertSimTest({ nodes: 1, seeds: [9n] }, scheduled)).rejects.toThrow(
      "CHRONOS_SEED=9 npx vitest run",
    );
    expect(existsSync(join(dir, "failures", "9.json"))).toBe(true);
    const explicit = join(dir, "explicit");
    const result = await runSimTest({ nodes: 1, seeds: [9n], chronosDir: explicit }, scheduled);
    expect(result.capsulePath).toBe(join(explicit, "failures", "9.json"));
  });
});

describe("scenario completion", () => {
  it("rejects invalid or unreplayable settings before running the scenario", async () => {
    const body = vi.fn();
    const valid = { nodes: 1, seeds: [9n] };
    for (const nodes of [0, -1, 0.5, Infinity, 257, [], [""], ["x".repeat(65)], ["a", "a"]]) {
      await expect(runSimTest({ ...valid, nodes }, body)).rejects.toThrow(/nodes/);
    }
    for (const maxSteps of [0, 1.5, 10_000_001]) {
      await expect(runSimTest({ ...valid, maxSteps }, body)).rejects.toThrow(/maxSteps/);
    }
    await expect(runSimTest({ ...valid, chaos: { crashProb: NaN } }, body)).rejects.toThrow(
      /crashProb/,
    );
    await expect(runSimTest({ ...valid, network: { maxLatency: -1 } }, body)).rejects.toThrow(
      /maxLatency/,
    );
    expect(body).not.toHaveBeenCalled();
    expect(existsSync(join(dir, "failures"))).toBe(false);
  });

  it("keeps bounded safety sweeps running and reports the first truncated seed", async () => {
    let runs = 0;
    const opts = { nodes: 1, seeds: [9n, 10n], maxSteps: 1 };
    const result = await runSimTest(opts, (sim) => {
      runs++;
      sim.addInvariant({ name: "safe", kind: "safety", check: () => true });
      return timed(sim);
    });
    expect(runs).toBe(2);
    expect(result).toEqual({ violated: false, seed: 9n, timedOut: true, livenessSkipped: false });
    await expect(assertSimTest(opts, timed)).resolves.toBeUndefined();
  });

  it("fails the Vitest assertion when the step budget skips a liveness check", async () => {
    const opts = { nodes: 1, seeds: [9n, 10n], maxSteps: 1 };
    const body: SimTestBody = (sim) => {
      sim.addInvariant({ name: "eventually", kind: "liveness", check: () => false });
      return timed(sim);
    };
    expect(await runSimTest(opts, body)).toEqual({
      violated: false,
      seed: 9n,
      timedOut: true,
      livenessSkipped: true,
    });
    await expect(assertSimTest(opts, body)).rejects.toThrow(/Seed 9.*maxSteps.*Liveness/);
    expect(existsSync(join(dir, "failures"))).toBe(false);
  });

  it("stops at a settle failure and records it exactly once", async () => {
    const sim = buildSimulator({ nodes: 1, seeds: 1 }, 0n);
    const out = await executeScenario(sim, async (s) => {
      s.addInvariant({ name: "first", kind: "safety", check: () => false });
      await timed(s);
      await s.settle();
    });
    expect(out.violation?.name).toBe("first");
    expect(sim.clock.now()).toBe(1);
    expect(sim.trace.events.filter((e) => e.kind === "invariant-violation")).toHaveLength(1);
  });

  it("retains the first failure when a scheduled callback catches its exception", async () => {
    const result = await runSimTest({ seeds: [9n], nodes: 1 }, (sim) => {
      sim.scheduler.schedule(3, () => {
        try {
          expectInvariant("caught", () => false);
        } catch {
          // The callback recovers locally but the invariant still failed.
        }
      });
    });
    expect(result.violated).toBe(true);
    expect(result.invariant?.name).toBe("caught");
  });

  it("reports rejected async predicates without leaking an unhandled rejection", async () => {
    for (const predicate of [
      () => Promise.reject(new Error("postcondition")),
      (_world: unknown) => Promise.reject(new Error("safety")),
    ]) {
      const result = await runSimTest({ seeds: [9n], nodes: 1 }, () => {
        // Exercise invalid JavaScript callers despite the synchronous TS contract.
        Reflect.apply(expectInvariant, undefined, ["async predicate", predicate]);
      });
      expect(result.invariant?.detail).toContain("must be synchronous");
      expect((await readCapsule(result.capsulePath!)).trace.events).toHaveLength(1);
    }
  });
});

describe("replay integrity", () => {
  it("replays a burst and corrupted deliveries from the recorded network configuration", async () => {
    const batch: SimTestBody = (sim) => {
      let intact = 0;
      sim.nodes[1]!.env.net.onReceive((_, payload) => {
        if (typeof payload === "number") intact++;
      });
      for (let i = 0; i < 5; i++) sim.nodes[0]!.env.net.send("b", i);
      sim.addInvariant({ name: "batch intact", kind: "liveness", check: () => intact === 5 });
    };
    const capsule = await readCapsule(networkFixture);
    const result = await replayCapsule(capsule, batch, simNetwork);
    expect(result.reproduced).toBe(true);
    expect(JSON.stringify(result.trace.events)).toBe(JSON.stringify(capsule.trace.events));
    expect((await replayCapsule(capsule, batch)).reproduced).toBe(false);
  });

  it("rejects malformed burst settings, fault probabilities and corruption markers", async () => {
    const capsule = await readCapsule(networkFixture);
    const { config } = capsule;
    const reject = (change: Record<string, unknown>) => {
      const network = { ...config.network, ...change };
      expect(() => validateCapsule({ ...capsule, config: { ...config, network } })).toThrow(InvalidCapsule);
    };
    for (const burstDrop of [null, [], 1, { p: 1 }, { r: 1 }]) reject({ burstDrop });
    for (const value of [-0.01, 1.01, NaN, Infinity, null, "1"]) {
      reject({ corruptProb: value });
      for (const field of ["p", "r", "lossProbBad"]) {
        reject({ burstDrop: { p: 1, r: 1, [field]: value } });
      }
    }
    const events = [{ ...capsule.trace.events[0], corrupted: "true" }];
    expect(() => validateCapsule({ ...capsule, trace: { ...capsule.trace, events } })).toThrow(InvalidCapsule);
  });

  it("retains the active simulation inside callbacks during the final flush", async () => {
    const result = await replayCapsule(fixture, scheduled);
    expect(result.reproduced).toBe(true);
    expect(result.trace.events).toEqual((await readCapsule(fixture)).trace.events);
    expect(() => expectInvariant("outside", () => true)).toThrow(/inside/);
  });

  it("matches the same recorded event after a JSON formatter reorders keys", async () => {
    const capsule = await readCapsule(fixture);
    const event = capsule.trace.events[0]!;
    capsule.trace.events[0] = Object.fromEntries(Object.entries(event).reverse()) as typeof event;
    expect((await replayCapsule(capsule, scheduled)).reproduced).toBe(true);
  });

  it("rejects mismatched failure metadata even when event bytes match", async () => {
    const capsule = await readCapsule(fixture);
    const { trace, invariant } = capsule;
    for (const altered of [
      { ...capsule, invariant: { ...invariant, detail: "different" } },
      { ...capsule, trace: { ...trace, seed: "10" } },
      { ...capsule, trace: { ...trace, nodes: ["different"] } },
      { ...capsule, trace: { ...trace, result: "timeout" as const } },
      { ...capsule, trace: { ...trace, config: {} } },
    ]) {
      const result = await replayCapsule(altered, scheduled);
      expect(result.trace.events).toEqual(trace.events);
      expect(result.reproduced).toBe(false);
    }
  });

  it("records, replays and shrinks the network factory's effective settings", async () => {
    const config = { minLatency: 8, maxLatency: 19, dropProb: 0.1, dupProb: 0.3 };
    const result = await runSimTest(
      {
        nodes: 1,
        seeds: [9n],
        maxSteps: 4,
        netFactory: (ctx) => new SimNetwork({ ...ctx, config }),
      },
      scheduled,
    );
    const capsule = await readCapsule(result.capsulePath!);
    expect(capsule.config.network).toEqual(config);
    expect(capsule.trace.config).toEqual(capsule.config);
    const netFactory: NetworkFactory = (ctx) => {
      if (!ctx.config) throw new Error("missing recorded network configuration");
      return new SimNetwork({ ...ctx, config: ctx.config });
    };
    expect((await replayCapsule(capsule, scheduled, netFactory)).reproduced).toBe(true);
    const changed = {
      ...capsule,
      config: { ...capsule.config, network: { ...config, dropProb: 0.4 } },
    };
    const ignored = await replayCapsule(
      changed,
      scheduled,
      (ctx) => new SimNetwork({ ...ctx, config }),
    );
    expect(ignored.trace.events).toEqual(capsule.trace.events);
    expect(ignored.reproduced).toBe(false);
    const shrunk = await shrinkCapsule(result.capsulePath!, scheduled, { netFactory });
    expect((await readCapsule(shrunk.shrunkPath!)).config.network).toEqual(config);
  });
});
