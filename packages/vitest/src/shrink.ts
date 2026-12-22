// Failure shrinking (§3.9, Phase 5.2 — advanced / experimental).
//
// Given a failing capsule + its scenario (body + optional netFactory), search
// for a SIMPLER still-failing config: greedily reduce each chaos knob
// (partitionProb / crashProb / restartProb) toward zero, then binary-search
// the smallest `maxSteps` cap that still reproduces the SAME invariant
// violation. The smallest config still failing makes a capsule far more
// actionable — "reproduces with zero partitions and just 30 steps" beats
// "100k steps of chaos".

import type { NetworkFactory } from "@sx4im/chronos-core";
import type { SimTestBody } from "./types.js";
import { readCapsule, buildCapsule, writeCapsuleTo } from "./capsule.js";
import { dirname, join, resolve } from "node:path";
import { ShrinkBudget, ShrinkBudgetExceeded, type ShrinkLimits } from "./shrinkBudget.js";
import {
  type Candidate,
  type ShrinkConfig,
  configOf,
  runCandidate,
  greedyShrink,
} from "./shrinkRunner.js";

export type { ShrinkConfig };

export interface ShrinkResult {
  /** 0 = complete, 1 = baseline did not reproduce, 2 = search cancelled. */
  exitCode: number;
  message: string;
  /** Did the baseline (original capsule) reproduce the recorded invariant? */
  reproduced: boolean;
  /** True only for a completed search that wrote a smaller capsule. */
  shrunk: boolean;
  /** Total `Simulator` runs performed (baseline + every probe). Each run stops
   *  early at the violation, so this is cheap even for a 100k-step capsule. */
  runs: number;
  /** Total scheduler steps executed, including those inside settle(). */
  steps: number;
  /** A cancelled search reports its best completed probe, but writes no file. */
  budgetExhausted?: keyof ShrinkLimits;
  /** Path of the shrunk capsule — written only when `shrunk === true`. */
  shrunkPath?: string;
  /** The config as recorded in the original capsule. */
  original: ShrinkConfig;
  /** Best reproduced config so far, or the original before any improvement. */
  reduced: ShrinkConfig;
  /** The invariant name the shrink matches candidates against. */
  invariantName: string;
}

export interface ShrinkOptions extends ShrinkLimits {
  /** Inject the same fault network the scenario shipped with (e.g. @sx4im/chronos-net's
   *  SimNetwork). Without it the Simulator uses core's dependency-free
   *  BasicNetwork — which can't reproduce a capsule whose faults came from a
   *  SimNetwork (the shrink then reports exit 1, "could not reproduce"). */
  netFactory?: NetworkFactory;
  /** Trusted output directory, created if missing. Defaults to the original
   *  capsule's own directory, so the shrunk capsule lands as a sibling — never
   *  overwriting the original. */
  outDir?: string;
  /** Optional progress callback: fired with a short stage label and the running
   *  total of `Simulator` runs. */
  onProgress?: (stage: string, runs: number) => void;
}

function fmtKnobs(label: string, c: ShrinkConfig): string {
  return (
    `${label} maxSteps=${c.maxSteps}, partitionProb=${c.partitionProb}, ` +
    `crashProb=${c.crashProb}, restartProb=${c.restartProb}\n`
  );
}

function stripControls(s: string): string {
  return s
    .replace(/\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]?/g, "")
    .replace(/\x1b[ -/]*[0-~]?/g, "")
    .replace(/[\x00-\x1f\x7f-\x9f]/g, "")
    .replace(/[\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g, "");
}

/** Shrink a failing capsule by greedily reducing chaos probabilities and binary-searching maxSteps. */
export async function shrinkCapsule(
  capsulePath: string,
  body: SimTestBody,
  options?: ShrinkOptions,
): Promise<ShrinkResult> {
  const capsule = await readCapsule(capsulePath);

  const netFactory = options?.netFactory;
  const invariantName = capsule.invariant.name;
  const displayInvariant = stripControls(invariantName);
  const original = configOf(capsule);

  const budget = new ShrinkBudget(options);
  let best: Candidate | undefined;
  try {
    best = await runCandidate(capsule, original, body, netFactory, budget);
    if (!best) {
      return {
        exitCode: 1,
        message:
          `✗ could NOT reproduce "${displayInvariant}" from seed ${capsule.seed} under this scenario.\n` +
          "  Check that the scenario and network factory match the recorded run.",
        reproduced: false,
        shrunk: false,
        runs: budget.runs,
        steps: budget.steps,
        original,
        reduced: original,
        invariantName,
      };
    }

    options?.onProgress?.("baseline", budget.runs);
    await greedyShrink(original, async (cfg, stage) => {
      const candidate = await runCandidate(capsule, cfg, body, netFactory, budget);
      if (candidate) best = candidate;
      options?.onProgress?.(stage, budget.runs);
      return candidate !== undefined;
    });
    budget.check();
  } catch (error) {
    if (!(error instanceof ShrinkBudgetExceeded)) throw error;
    const reduced = best?.cfg ?? original;
    return {
      exitCode: 2,
      message:
        `Shrink stopped at ${error.limit} after ${budget.runs} run(s) and ${budget.steps} steps.\n` +
        (best ? fmtKnobs("  Best reproduced config:", reduced) : "  No complete reproduction.\n") +
        "  No capsule written.",
      budgetExhausted: error.limit,
      reproduced: best !== undefined,
      shrunk: false,
      runs: budget.runs,
      steps: budget.steps,
      original,
      reduced,
      invariantName,
    };
  }

  const { runs, steps } = budget;
  const reduced = best.cfg;
  if (reduced === original) {
    return {
      exitCode: 0,
      message:
        `capsule "${capsule.seed}" already reproduces with a minimal config — no knob could be ` +
        `further reduced while still failing (${runs} run(s)).`,
      reproduced: true,
      shrunk: false,
      runs,
      steps,
      original,
      reduced,
      invariantName,
    };
  }

  const outDir = options?.outDir ?? dirname(capsulePath);
  let shrunkPath = join(outDir, `${capsule.seed}.shrunk.json`);
  if (resolve(shrunkPath) === resolve(capsulePath)) {
    shrunkPath = join(outDir, `${capsule.seed}.reduced.json`);
  }
  await writeCapsuleTo(shrunkPath, buildCapsule(best.sim.seed, best.sim, best.violation));

  return {
    exitCode: 0,
    message:
      `✓ shrunk capsule for seed ${capsule.seed} ("${displayInvariant}") — ${runs} run(s).\n` +
      fmtKnobs("  original:", original) +
      fmtKnobs("  shrunk:  ", reduced) +
      `\n  written: ${stripControls(shrunkPath)}`,
    reproduced: true,
    shrunk: true,
    runs,
    steps,
    shrunkPath,
    original,
    reduced,
    invariantName,
  };
}
