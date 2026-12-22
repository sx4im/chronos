import { describe, it, expect } from "vitest";
import { simTest, runSimTest, executeScenario, expectInvariant, readCapsule, replayCapsule, type SimTestBody } from "@sx4im/chronos-vitest";
import { buildSimulator } from "@sx4im/chronos-vitest/engine";
import { Simulator } from "@sx4im/chronos-core";
import { simNetwork } from "@sx4im/chronos-net";
import { fileURLToPath } from "node:url";
import { LwwRegister } from "./crdt.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  crdtNetFactory,
  crdtChaos,
  CRDT_MAX_STEPS,
  crdtSafetyBody,
} from "./harness.js";

const dir = (): string => mkdtempSync(join(tmpdir(), "chronos-crdt-"));

describe("crdt — LWW register convergence under Chronos", () => {
  simTest(
    "strong eventual consistency holds (40 seeds, faults only)",
    { seeds: 40, nodes: 3, netFactory: crdtNetFactory, maxSteps: CRDT_MAX_STEPS, chronosDir: dir() },
    crdtSafetyBody,
  );

  simTest(
    "strong eventual consistency holds (200 seeds, chaos)",
    {
      seeds: 200,
      nodes: 3,
      netFactory: crdtNetFactory,
      chaos: crdtChaos,
      maxSteps: CRDT_MAX_STEPS,
      chronosDir: dir(),
    },
    crdtSafetyBody,
  );

  it(
    "sweeps 1000 seeds with chaos and finds no violator",
    { timeout: 120_000 },
    async () => {
      const out = await runSimTest(
        {
          seeds: 1000,
          nodes: 3,
          netFactory: crdtNetFactory,
          chaos: crdtChaos,
          maxSteps: CRDT_MAX_STEPS,
          chronosDir: dir(),
        },
        crdtSafetyBody,
      );
      expect(out.violated).toBe(false);
      expect(out.timedOut).not.toBe(true);
      expect(out.capsulePath).toBeUndefined();
    },
  );

  it("is deterministic: the same seed yields a bit-identical trace", async () => {
    const opts = {
      seeds: 1,
      nodes: 3,
      netFactory: crdtNetFactory,
      chaos: crdtChaos,
      maxSteps: CRDT_MAX_STEPS,
    } as const;

    const runOnce = async (seed: bigint) => {
      const sim = buildSimulator(opts, seed);
      expect(await executeScenario(sim, crdtSafetyBody)).toEqual({ timedOut: false });
      return sim.trace.events;
    };

    const a = await runOnce(42n);
    const b = await runOnce(42n);
    expect(b).toEqual(a);
  });

  it("preserves every local write even at the same virtual millisecond", () => {
    const sim = new Simulator({ nodes: 1, seed: 1 });
    const register = new LwwRegister(sim.nodes[0]!.env, "initial", []);
    register.write("first");
    expect(register.value).toBe("first");
    const first = register.state;
    register.write("second");
    expect(register.value).toBe("second");
    expect(register.state.timestamp).toBeGreaterThan(first.timestamp);
    expect(sim.clock.now()).toBe(0);
  });

  it("recovers the partitioned seed 55 and preserves its replay settings", async () => {
    const path = fileURLToPath(new URL("./fixtures/chaos-55.json", import.meta.url));
    const capsule = await readCapsule(path);
    expect(capsule.trace.events.some((event) => event.kind === "partition")).toBe(true);
    const result = await replayCapsule(capsule, crdtSafetyBody, simNetwork);
    expect(result.trace.result).toBe("ok");
    expect(result.trace.config).toEqual(capsule.config);
    expect(result.reproduced).toBe(false);
    expect(await replayCapsule(capsule, crdtSafetyBody, simNetwork)).toEqual(result);
  });

  it("runs actual crashes and partitions before one fully reliable repair round", async () => {
    const sim = new Simulator({
      seed: 1, nodes: 3, netFactory: simNetwork,
      network: { dropProb: 1 },
      chaos: { crashProb: 1, partitionProb: 1, maxCrashFraction: 0.34 },
    });
    const config = sim.configSnapshot();
    expect(await executeScenario(sim, crdtSafetyBody)).toEqual({ timedOut: false });
    const kinds = sim.trace.events.map((event) => event.kind);
    expect(kinds).toContain("partition");
    expect(kinds).toContain("crash");
    expect(kinds).toContain("restart");
    expect(kinds.indexOf("deliver")).toBeGreaterThan(kinds.indexOf("restart"));
    expect(sim.configSnapshot()).toEqual(config);
  });

  it("catches invariants registered after settlement if inconsistent", async () => {
    const opts = {
      seeds: 1,
      nodes: 3,
      netFactory: crdtNetFactory,
      maxSteps: CRDT_MAX_STEPS,
    } as const;

    const buggyBody: SimTestBody = async (sim) => {
      await sim.settle();
      expectInvariant("should-fail-if-broken", (_world) => {
        throw new Error("artificially-broken-crdt");
      });
    };

    const sim = buildSimulator(opts, 42n);
    const result = await executeScenario(sim, buggyBody);
    expect(result.violation?.name).toBe("should-fail-if-broken");
    expect(result.violation?.detail).toContain("artificially-broken-crdt");
  });
});
