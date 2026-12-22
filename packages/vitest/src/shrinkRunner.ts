// Candidate simulator runner and greedy/binary search shrink algorithm for Failure Shrinking.

import { Simulator, StrictModeViolation, type NetworkFactory } from "@sx4im/chronos-core";
import type { FailureCapsule, SimTestBody } from "./types.js";
import { executeScenario, matchesReplay } from "./engine.js";
import { buildCapsule } from "./capsule.js";
import { ShrinkBudgetExceeded, type ShrinkBudget } from "./shrinkBudget.js";

export interface ShrinkConfig {
  maxSteps: number;
  partitionProb: number;
  crashProb: number;
  restartProb: number;
}

// The halving tail snaps to exactly 0 once a prob is below 0.1% — a sub-0.001
// fault rate reads as "essentially none" to a human.
const SHRINK_PROB_SNAP = 1e-3;

/** Halve a chaos probability toward zero, snapping to exactly 0 once small. */
export function reducedProb(p: number): number {
  if (p <= SHRINK_PROB_SNAP) return 0;
  return p / 2;
}

export function configOf(capsule: FailureCapsule): ShrinkConfig {
  return {
    maxSteps: capsule.maxSteps,
    partitionProb: capsule.config.chaos.partitionProb,
    crashProb: capsule.config.chaos.crashProb,
    restartProb: capsule.config.chaos.restartProb,
  };
}

/** Build a `Simulator` for one candidate config. */
export function buildSimFor(
  capsule: FailureCapsule,
  cfg: ShrinkConfig,
  netFactory: NetworkFactory | undefined,
  budget: ShrinkBudget,
): Simulator {
  return new Simulator({
    seed: BigInt(capsule.seed),
    nodes: capsule.nodes,
    maxSteps: cfg.maxSteps,
    beforeStep: budget.beforeStep,
    network: capsule.config.network,
    chaos: {
      partitionProb: cfg.partitionProb,
      crashProb: cfg.crashProb,
      restartProb: cfg.restartProb,
      maxPartitionMs: capsule.config.chaos.maxPartitionMs,
      maxCrashFraction: capsule.config.chaos.maxCrashFraction,
    },
    ...(netFactory !== undefined ? { netFactory } : {}),
  });
}

export interface Candidate {
  cfg: ShrinkConfig;
  sim: Simulator;
  violation: FailureCapsule["invariant"];
}

/** The original must replay exactly. Simpler probes may have shorter traces,
 * but must still fail the same named invariant. */
export async function runCandidate(
  capsule: FailureCapsule,
  cfg: ShrinkConfig,
  body: SimTestBody,
  netFactory: NetworkFactory | undefined,
  budget: ShrinkBudget,
): Promise<Candidate | undefined> {
  budget.startRun();
  const sim = buildSimFor(capsule, cfg, netFactory, budget);
  let violation: FailureCapsule["invariant"] | undefined;
  try {
    ({ violation } = await executeScenario(sim, body));
  } catch (error) {
    // A simpler config can invalidate a scenario precondition. Do not
    // mistake a broken harness or cancellation for a failed probe.
    if (
      budget.runs === 1 ||
      error instanceof StrictModeViolation ||
      error instanceof RangeError ||
      error instanceof ShrinkBudgetExceeded
    )
      throw error;
  }
  budget.check();
  if (!violation || violation.name !== capsule.invariant.name) return;
  if (budget.runs === 1) {
    const trace = buildCapsule(sim.seed, sim, violation).trace;
    if (!matchesReplay(capsule, violation, trace)) return;
  }
  return { cfg, sim, violation };
}

/** Greedily halve probabilities, then search for the shortest step budget. */
export async function greedyShrink(
  start: ShrinkConfig,
  probe: (cfg: ShrinkConfig, stage: string) => Promise<boolean>,
): Promise<void> {
  let cfg = start;
  for (const key of ["partitionProb", "crashProb", "restartProb"] as const) {
    while (cfg[key] > 0) {
      const next = reducedProb(cfg[key]);
      const trial = { ...cfg, [key]: next };
      if (!(await probe(trial, `${key}→${next}`))) break;
      cfg = trial;
    }
  }

  let lo = 1;
  let hi = cfg.maxSteps;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const trial = { ...cfg, maxSteps: mid };
    if (await probe(trial, `maxSteps→${mid}`)) {
      hi = mid;
      cfg = trial;
    } else {
      lo = mid + 1;
    }
  }
}
