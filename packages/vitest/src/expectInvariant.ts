// expectInvariant (§4.4) — assert a property inside a sim body.
//
// Two forms, dispatched on arity so the same call site reads naturally:
//   expectInvariant("name", () => cond)        // synchronous post-condition:
//                                              //   evaluated immediately;
//                                              //   throws on failure.
//   expectInvariant("name", (w) => cond)       // safety invariant: registered
//                                              //   on the sim and checked
//                                              //   after every scheduler step.
//
// The "active sim" is a module-level registrar set by simTest/replayTest around
// each body invocation, so `expectInvariant` can be imported bare and called
// inside the body — matching the spec's §4.1 example. With `exactOptional...`
// in mind the only shared state is the active sim reference.

import { AsyncLocalStorage } from "node:async_hooks";
import { InvariantViolated, type Simulator, type WorldView } from "@sx4im/chronos-core";

type InvariantPredicate = ((world: WorldView) => boolean | void) | (() => boolean | void);

const activeStorage = new AsyncLocalStorage<Simulator>();
let fallbackActive: Simulator | null = null;

/** Called by simTest/replayTest before invoking a body. */
export function setActiveSim(sim: Simulator): void {
  fallbackActive = sim;
}

/** Called in a `finally` after the body completes. */
export function clearActiveSim(): void {
  fallbackActive = null;
}

/** Run an async function within the context of an active Simulator. */
export function runWithActiveSim<R>(sim: Simulator, fn: () => R): R {
  setActiveSim(sim);
  try {
    return activeStorage.run(sim, fn);
  } finally {
    clearActiveSim();
  }
}

/** Retrieve the current active Simulator, preferring ALS context over fallback. */
export function getActiveSim(): Simulator | null {
  return activeStorage.getStore() ?? fallbackActive;
}

export function expectInvariant(name: string, predicate: InvariantPredicate): void {
  const sim = getActiveSim();
  if (sim === null) {
    throw new Error(
      "expectInvariant must be called inside a simTest/replayTest body while the sim is active",
    );
  }

  const postcondition = predicate.length === 0;
  if (!postcondition) {
    sim.addInvariant({ name, kind: "safety", check: predicate });
    // A world check registered after settle still needs one evaluation, even
    // if no more steps run. Other world checks run in the per-step checker.
    if (sim.scheduler.hasPending()) return;
  }

  let detail: string;
  try {
    const result: unknown = postcondition
      ? (predicate as () => unknown)()
      : predicate(sim.getWorld());
    if (result !== null && typeof result === "object" && "then" in result) {
      // Reject the unsupported predicate synchronously, while observing its
      // rejection so it cannot leak into the next seed as an unhandled error.
      void Promise.resolve(result).catch(() => undefined);
      throw new Error(
        `expectInvariant predicate "${name}" must be synchronous (returned a Promise)`,
      );
    }
    if (result !== false) return;
    detail = "expectInvariant returned false";
  } catch (error) {
    detail = `threw: ${error instanceof Error ? error.message : String(error)}`;
  }
  sim.trace.append(sim.clock.now(), { kind: "invariant-violation", name, detail });
  throw new InvariantViolated(name, detail);
}
