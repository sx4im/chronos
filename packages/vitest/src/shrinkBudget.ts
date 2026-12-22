/** Limits apply to the whole search, including its initial reproduction. */
export interface ShrinkLimits {
  /** Maximum candidate runs. Defaults to 100. */
  maxRuns?: number;
  /** Maximum total scheduler steps across all candidates. Defaults to 1,000,000. */
  maxTotalSteps?: number;
  /** Cooperative deadline checked at run and step boundaries. Defaults to 30,000 ms. */
  timeoutMs?: number;
}

export class ShrinkBudgetExceeded extends Error {
  constructor(readonly limit: keyof ShrinkLimits) {
    super(`shrink budget exhausted (${limit})`);
  }
}

function positiveLimit(
  name: keyof ShrinkLimits,
  value: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new RangeError(`${name} must be an integer between 1 and ${max}`);
  }
  return value;
}

/** External cancellation only. It cannot change a simulation's time, produce
 * a trace, or turn a partially executed probe into a successful shrink. */
export class ShrinkBudget {
  runs = 0;
  steps = 0;
  private readonly maxRuns: number;
  private readonly maxTotalSteps: number;
  private readonly deadline: AbortSignal;
  private stopped?: ShrinkBudgetExceeded;

  constructor(limits: ShrinkLimits = {}) {
    this.maxRuns = positiveLimit("maxRuns", limits.maxRuns ?? 100);
    this.maxTotalSteps = positiveLimit("maxTotalSteps", limits.maxTotalSteps ?? 1_000_000);
    this.deadline = AbortSignal.timeout(
      positiveLimit("timeoutMs", limits.timeoutMs ?? 30_000, 2_147_483_647),
    );
  }

  private stop(limit: keyof ShrinkLimits): never {
    this.stopped = new ShrinkBudgetExceeded(limit);
    throw this.stopped;
  }

  check(): void {
    // A scenario may catch a settle() exception. Keep cancellation latched.
    if (this.stopped) throw this.stopped;
    if (this.deadline.aborted) this.stop("timeoutMs");
  }

  startRun(): void {
    this.check();
    if (this.runs >= this.maxRuns) this.stop("maxRuns");
    this.runs++;
  }

  readonly beforeStep = (): void => {
    this.check();
    if (this.steps >= this.maxTotalSteps) this.stop("maxTotalSteps");
    this.steps++;
  };
}
