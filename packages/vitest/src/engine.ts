// The pure replay/scenario engine (§4.4) — no Vitest import.
//
// `simTest` and `replayTest` (their own modules) are the thin Vitest wrappers
// over this engine. `@sx4im/chronos-vitest/engine` re-exports these functions so a
// non-test consumer — the `@sx4im/chronos-cli` bin — can replay a capsule without
// linking Vitest at runtime (the bin stays lean; importing the main barrel of
// `@sx4im/chronos-vitest` would transitively load `vitest` via the simTest/replayTest
// wrappers).

import {
  Simulator,
  InvariantViolated,
  installGuards,
  createEnv,
  noopNet,
  type NetworkFactory,
  type Trace,
  type StrictLevel,
  type SimEnv,
} from "@sx4im/chronos-core";
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import type { FailureCapsule, SimTestBody, SimTestOptions, ScenarioOutcome } from "./types.js";
import { runWithActiveSim } from "./expectInvariant.js";
import { writeCapsule, readCapsule, validateCapsule, validateScenario, validateConfig } from "./capsule.js";
import { resolveSeeds } from "./seeds.js";

export { resolveSeeds, MAX_SWEEP_SEEDS } from "./seeds.js";
export { readBoundedFile } from "./capsuleFile.js";

// Re-export the JSON-serializable contract types so a subpath consumer
// (`@sx4im/chronos-cli` via `@sx4im/chronos-vitest/engine`) can type a capsule/driver
// without importing the main barrel (which would transitively load Vitest).
export type { FailureCapsule, SimTestBody, SimTestOptions, ScenarioOutcome } from "./types.js";

// Re-export the capsule I/O too: capsule.ts has no Vitest dependency (only
// node:fs and @sx4im/chronos-core), so surfacing it on the vitest-free `engine`
// subpath lets the CLI bin read/build/write capsules without linking Vitest.
export {
  readCapsule,
  parseCapsule,
  buildCapsule,
  writeCapsule,
  writeCapsuleTo,
  validateCapsule,
  InvalidCapsule,
  type CapsuleWriteResult,
} from "./capsule.js";

// Re-export failure shrinking engine
export {
  shrinkCapsule,
  type ShrinkConfig,
  type ShrinkResult,
  type ShrinkOptions,
} from "./shrink.js";

/** The strict-mode level `executeScenario` installs around the body. Defaults to
 *  `route` — forgotten globals are redirected into the sim's own entropy sources
 *  (virtual clock + seeded RNG + scheduler), so a stray `Date.now()`/`Math.random()`
 *  can't silently turn a deterministic run nondeterministic. `CHRONOS_STRICT=throw`
 *  surfaces the contract violation loudly (CI); `CHRONOS_STRICT=off` disables it. */
function strictLevel(): StrictLevel | "off" {
  const v = process.env.CHRONOS_STRICT;
  if (v === "throw") return "throw";
  if (v === "off") return "off";
  return "route";
}

/** A SimEnv for the global guards: routing forgotten globals through the sim's
 *  actual clock/RNG/scheduler (with a sentinel nodeId and a no-op net) keeps the
 *  run deterministic — the one-entropy-source / one-time-source contract holds
 *  even when the SUT forgot the DI contract. A forgotten timer is scheduled with
 *  `__chronos_global__`; it fires during the flush but is never node-crashable. */
function globalEnv(sim: Simulator): SimEnv {
  return createEnv({
    scheduler: sim.scheduler,
    clock: sim.clock,
    rng: sim.rng,
    nodeId: "__chronos_global__",
    net: noopNet,
  });
}

function buildSim(opts: SimTestOptions, seed: bigint): Simulator {
  validateScenario(opts.nodes, opts.maxSteps);
  const simOpts: ConstructorParameters<typeof Simulator>[0] = {
    seed,
    nodes: opts.nodes,
    ...(opts.maxSteps !== undefined ? { maxSteps: opts.maxSteps } : {}),
    ...(opts.network !== undefined ? { network: opts.network } : {}),
    ...(opts.chaos !== undefined ? { chaos: opts.chaos } : {}),
    ...(opts.netFactory !== undefined ? { netFactory: opts.netFactory } : {}),
  };
  const sim = new Simulator(simOpts);
  validateConfig(sim.configSnapshot());
  return sim;
}

/** Build a Simulator for one seed — the shared wiring `runSimTest`,
 * `replayCapsule`, and `chronos sweep` all reuse. Exposed (Vitest-free) so a
 * non-test consumer can run a per-seed sweep without duplicating the construction. */
export function buildSimulator(opts: SimTestOptions, seed: bigint): Simulator {
  return buildSim(opts, seed);
}

/** Run the body + a final flush; detect a violation via the body (sync
 * expectInvariant throws), the final `sim.run()` result, or the trace.
 *
 * Strict guards (§3.5) are installed by default — `route` level — around the
 * body AND the final `sim.run()` flush, restored in `finally` so they never
 * leak across tests. Routing forgotten globals into the sim's own entropy
 * sources preserves "one entropy source, one time source" even when the SUT
 * forgot the DI contract. `CHRONOS_STRICT=throw` makes accidental entropy throw
 * loudly (CI); `CHRONOS_STRICT=off` disables it. The flush is under guards too,
 * because the SUT's message/timer continuations run during it — that is where
 * most of the actual system code executes. */
export async function executeScenario(
  sim: Simulator,
  body: SimTestBody,
): Promise<{
  violation?: { name: string; detail: string };
  /** true ⇔ the final flush exhausted maxSteps with events pending (truncated
   *  run — liveness was NOT checked). */
  timedOut?: boolean;
}> {
  const level = strictLevel();
  const run = () =>
    runWithActiveSim(sim, async () => {
      try {
        await body(sim);
      } catch (e) {
        if (!(e instanceof InvariantViolated)) throw e;
        // settle() and inline expectInvariant already recorded the failure.
        // Never flush pending events past the first failing step.
        if (!sim.trace.events.some((ev) => ev.kind === "invariant-violation")) {
          sim.trace.append(sim.clock.now(), {
            kind: "invariant-violation",
            name: e.invariant,
            detail: e.detail,
          });
        }
      }
      const beforeFlush = recordedFailure(sim);
      if (beforeFlush) return { violation: beforeFlush, timedOut: false };
      // The same async context and guards cover scheduled callbacks during
      // the final flush, including expectInvariant calls inside those callbacks.
      const result = await sim.run({ maxSteps: sim.maxSteps });
      // User callbacks can catch an inline assertion. Its trace is still
      // authoritative, even if no exception escaped to Simulator.run().
      const failure = recordedFailure(sim);
      if (failure) return { violation: failure, timedOut: false };
      return { timedOut: result.status === "timeout" };
    });
  if (level === "off") return run();
  // Keep the guard's async context out of the host calling executeScenario.
  return AsyncLocalStorage.bind(async () => {
    const guards = installGuards(globalEnv(sim), level);
    try {
      return await run();
    } finally {
      guards.restore();
    }
  })();
}

function recordedFailure(sim: Simulator): FailureCapsule["invariant"] | undefined {
  const event = sim.trace.events.find((entry) => entry.kind === "invariant-violation");
  if (event?.kind === "invariant-violation") return { name: event.name, detail: event.detail };
  return undefined;
}

/** Run the scenario across seeds; stop at the first violating seed and write a
 * capsule. Returns the outcome per seed (pure — usable outside Vitest). */
export async function runSimTest(
  opts: SimTestOptions,
  body: SimTestBody,
): Promise<ScenarioOutcome> {
  const dir = opts.chronosDir ?? process.env.CHRONOS_DIR ?? ".chronos";
  let firstTimeout: bigint | undefined;
  for (const seed of resolveSeeds(opts)) {
    const sim = buildSim(opts, seed);
    const { violation, timedOut } = await executeScenario(sim, body);
    if (violation) {
      const capsulePath = await writeCapsule(dir, seed, sim, violation);
      return { violated: true, seed, invariant: violation, capsulePath };
    }
    if (timedOut) {
      if (sim.hasLivenessInvariants) {
        return { violated: false, seed, timedOut: true, livenessSkipped: true };
      }
      // A bounded safety sweep is useful even for perpetual systems.
      // Continue collecting coverage and report the first truncated seed.
      firstTimeout ??= seed;
    }
  }
  return firstTimeout === undefined
    ? { violated: false, seed: 0n }
    : { violated: false, seed: firstTimeout, timedOut: true, livenessSkipped: false };
}

/** Re-run a capsule: rebuild the sim and (if a body is given) prove reproduction.
 * Returns the rebuilt sim's outcome + trace, for unit testing the wrapper. */
export async function replayCapsule(
  source: string | FailureCapsule,
  body?: SimTestBody,
  netFactory?: NetworkFactory,
): Promise<{
  reproduced: boolean;
  violation?: { name: string; detail: string };
  trace: ReturnType<Simulator["trace"]["toTrace"]>;
}> {
  // readCapsule → validateCapsule already guarantees: `seed` is a decimal
  // integer string (so BigInt can't throw), `nodes` is a non-empty array of
  // bounded strings, `maxSteps` is an integer in [1, 10^7], and the network /
  // chaos configs are finite and in range — so none of these can silently
  // corrupt the scheduler or disable chaos (the B2 corruption path is closed
  // at the validation boundary, not here).
  const capsule = typeof source === "string" ? await readCapsule(source) : validateCapsule(source);

  const simOpts: ConstructorParameters<typeof Simulator>[0] = {
    seed: BigInt(capsule.seed),
    nodes: capsule.nodes,
    maxSteps: capsule.maxSteps,
    network: capsule.config.network,
    chaos: capsule.config.chaos,
    ...(netFactory !== undefined ? { netFactory } : {}),
  };
  const sim = new Simulator(simOpts);

  let violation: { name: string; detail: string } | undefined;
  let timedOut = false;
  if (body) {
    const out = await executeScenario(sim, body);
    violation = out.violation;
    timedOut = out.timedOut === true;
  } else {
    const result = await sim.run({ maxSteps: sim.maxSteps });
    if (result.status === "violation") {
      violation = { name: result.invariant, detail: result.detail };
    }
    if (result.status === "timeout") {
      // A truncated replay is recorded as `timeout`, never silently as "ok".
      timedOut = true;
    }
  }

  const trace = sim.trace.toTrace(
    capsule.seed,
    sim.configSnapshot(),
    sim.nodes.map((n) => n.id),
    violation ? "violation" : timedOut ? "timeout" : "ok",
  );

  const reproduced = matchesReplay(capsule, violation, trace);
  return {
    reproduced,
    ...(violation !== undefined ? { violation } : {}),
    trace,
  };
}

/** Replay and shrink must agree on whether a baseline reproduces. */
export function matchesReplay(
  capsule: FailureCapsule,
  violation: FailureCapsule["invariant"] | undefined,
  trace: Trace,
): boolean {
  return (
    !!violation &&
    violation.name === capsule.invariant.name &&
    violation.detail === capsule.invariant.detail &&
    trace.result === "violation" &&
    capsule.trace.result === "violation" &&
    trace.seed === capsule.seed &&
    capsule.trace.seed === capsule.seed &&
    isDeepStrictEqual(trace.nodes, capsule.trace.nodes) &&
    isDeepStrictEqual(capsule.config, capsule.trace.config) &&
    isDeepStrictEqual(trace.config, capsule.trace.config) &&
    // Keep event order strict, but object key order is irrelevant in JSON.
    isDeepStrictEqual(trace.events, capsule.trace.events)
  );
}
