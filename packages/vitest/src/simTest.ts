// simTest (§4.4) — the Vitest wrapper over the pure engine.
//
// `simTest` runs a scenario across seeds; on the first violating seed it writes a
// failure capsule and fails the Vitest test with the seed + capsule path. Only
// the Vitest glue lives here — `runSimTest`/`resolveSeeds`/`executeScenario` live
// in `./engine.ts` (vitest-free) so the `@sx4im/chronos-cli` bin can replay capsules
// without importing Vitest. Honors the `CHRONOS_SEED` env var to force a single
// seed (CI replay); built on Vitest's `test`.

import { test } from "vitest";
import type { SimTestBody, SimTestOptions } from "./types.js";
import { runSimTest } from "./engine.js";

export interface SimTestFn {
  (name: string, opts: SimTestOptions, body: SimTestBody): void;
  only: (name: string, opts: SimTestOptions, body: SimTestBody) => void;
  skip: (name: string, opts: SimTestOptions, body: SimTestBody) => void;
}

// Minimal callable shape we need from vitest's `test` / `test.only` / `test.skip`.
// vitest's `test` is a TestAPI; `.only`/`.skip` are the narrower ChainableFunction. Both
// satisfy this plain `(name, fn)` signature, which is all `register` uses — so we avoid
// the TestAPI-vs-ChainableFunction mismatch exactOptional strictness surfaces.
type TestRegistrar = (name: string, fn: () => void | Promise<void>) => void;

/** The assertion used by simTest, simTest.only and simTest.skip. */
export async function assertSimTest(opts: SimTestOptions, body: SimTestBody): Promise<void> {
  const result = await runSimTest(opts, body);
  if (result.livenessSkipped) {
    throw new Error(
      `Seed ${result.seed} reached maxSteps (${opts.maxSteps ?? 100_000}) with events pending. ` +
        "Liveness checks were skipped. Increase maxSteps or let the scenario drain.",
    );
  }
  if (result.violated && result.invariant && result.capsulePath) {
    throw new Error(
      `✗ seed ${result.seed} violated "${result.invariant.name}" — ${result.invariant.detail}\n` +
        `  → wrote capsule: ${result.capsulePath}\n` +
        `  → re-run this seed: CHRONOS_SEED=${result.seed} npx vitest run`,
    );
  }
}

function register(
  api: TestRegistrar,
): (name: string, opts: SimTestOptions, body: SimTestBody) => void {
  return (name, opts, body) => api(name, () => assertSimTest(opts, body));
}

export const simTest = register(test) as SimTestFn;
simTest.only = register(test.only);
simTest.skip = register(test.skip);
