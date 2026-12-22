import { describe, it, expect } from "vitest";
import { simTest, runSimTest, executeScenario } from "@sx4im/chronos-vitest";
import { buildSimulator } from "@sx4im/chronos-vitest/engine";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  twoPhaseNetFactory,
  twoPhaseChaos,
  TWO_PHASE_MAX_STEPS,
  twoPhaseSafetyBody,
} from "./harness.js";

const dir = (): string => mkdtempSync(join(tmpdir(), "chronos-2pc-"));

describe("twophase-commit — Atomicity under Chronos", () => {
  simTest(
    "atomicity & non-spontaneous commit hold (40 seeds, faults only)",
    { seeds: 40, nodes: 3, netFactory: twoPhaseNetFactory, maxSteps: TWO_PHASE_MAX_STEPS, chronosDir: dir() },
    twoPhaseSafetyBody,
  );

  simTest(
    "atomicity & non-spontaneous commit hold (200 seeds, chaos)",
    {
      seeds: 200,
      nodes: 3,
      netFactory: twoPhaseNetFactory,
      chaos: twoPhaseChaos,
      maxSteps: TWO_PHASE_MAX_STEPS,
      chronosDir: dir(),
    },
    twoPhaseSafetyBody,
  );

  it(
    "sweeps 1000 seeds with chaos and finds no violator",
    { timeout: 120_000 },
    async () => {
      const out = await runSimTest(
        {
          seeds: 1000,
          nodes: 3,
          netFactory: twoPhaseNetFactory,
          chaos: twoPhaseChaos,
          maxSteps: TWO_PHASE_MAX_STEPS,
          chronosDir: dir(),
        },
        twoPhaseSafetyBody,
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
      netFactory: twoPhaseNetFactory,
      chaos: twoPhaseChaos,
      maxSteps: TWO_PHASE_MAX_STEPS,
    } as const;

    const runOnce = async (seed: bigint) => {
      const sim = buildSimulator(opts, seed);
      expect(await executeScenario(sim, twoPhaseSafetyBody)).toEqual({ timedOut: false });
      return sim.trace.events;
    };

    const a = await runOnce(77n);
    const b = await runOnce(77n);
    expect(b).toEqual(a);
  });

  it("covers both unanimous commits and abort votes without hitting the step cap", async () => {
    const decisions = new Set<string>();
    for (let seed = 0n; seed < 8n; seed++) {
      const sim = buildSimulator({
        seeds: 1, nodes: 3, network: { minLatency: 1, maxLatency: 1 },
        maxSteps: TWO_PHASE_MAX_STEPS,
      }, seed);
      expect(await executeScenario(sim, twoPhaseSafetyBody)).toEqual({ timedOut: false });
      for (const event of sim.trace.events) {
        if (event.kind !== "deliver") continue;
        if (event.summary.includes("GLOBAL_COMMIT")) decisions.add("commit");
        if (event.summary.includes("GLOBAL_ABORT")) decisions.add("abort");
      }
    }
    expect(decisions).toEqual(new Set(["commit", "abort"]));
  });
});
