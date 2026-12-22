// chronos replay (§3.18, §4.5) — re-run a saved failure capsule and prove
// reproduction. A capsule stores { seed, config } (the minimum to reproduce)
// plus the Trace (for humans). Reproduction needs the system-under-test itself:
// a "scenario" module exporting { body, netFactory? }. With a scenario, this
// rebuilds the sim from the capsule's seed+config and re-runs the body, proving
// the same violation recurs with a bit-identical Trace (the determinism proof).
// Without a scenario, it reports the recorded result and how to reproduce —
// never silently pretending it reproduced.

import { replayCapsule, readCapsule, type SimTestBody, type FailureCapsule } from "@sx4im/chronos-vitest/engine";
import type { NetworkFactory } from "@sx4im/chronos-core";
import { toFileUrl, resolveCapsulePath, resolveScenarioPath, capsuleReadError } from "./util.js";
import { compareEvents } from "./diff.js";
import { safeText } from "./sanitize.js";

export interface ScenarioModule {
  body: SimTestBody;
  netFactory?: NetworkFactory;
}

export interface ReplayResult {
  exitCode: number;
  message: string;
  reproduced: boolean;
}

/** Dynamic-import a scenario module. Honors both `export default {…}` and named
 * `export { body, netFactory }`. Throws if `body` isn't a function — the caller
 * turns that into a graceful exit-2. */
export async function loadScenario(scenarioPath: string): Promise<ScenarioModule> {
  const resolved = resolveScenarioPath(scenarioPath);
  const url = toFileUrl(resolved);
  const mod = (await import(url)) as Partial<ScenarioModule> & { default?: ScenarioModule };
  const s = (mod.default ?? mod) as Partial<ScenarioModule>;
  if (typeof s.body !== "function") {
    throw new Error(`scenario "${scenarioPath}" did not export a \`body\` function`);
  }
  return {
    body: s.body,
    ...(s.netFactory !== undefined ? { netFactory: s.netFactory } : {}),
  };
}

/** Replay `capsulePath`. With `scenarioPath`, prove reproduction; without it,
 * report the recorded outcome and how to reproduce. Returns an exit code plus a
 * single human-readable message — the bin prints it; tests assert on it. */
export async function replayCommand(
  capsulePath: string,
  scenarioPath?: string,
  json = false,
): Promise<ReplayResult> {
  let capsule: FailureCapsule;
  try {
    capsule = await readCapsule(resolveCapsulePath(capsulePath));
  } catch (e) {
    return {
      exitCode: 2,
      message: capsuleReadError(capsulePath, e),
      reproduced: false,
    };
  }

  const recorded = {
    seed: capsule.seed,
    nodes: capsule.nodes,
    invariant: capsule.invariant,
    result: capsule.trace.result,
    events: capsule.trace.events.length,
  };
  if (scenarioPath === undefined) {
    if (json) {
      return {
        exitCode: 0, reproduced: false,
        message: JSON.stringify({ ...recorded, attempted: false, reproduced: false }, null, 2),
      };
    }
    const status = safeText(capsule.trace.result);
    const invName = safeText(capsule.invariant.name);
    const invDetail = safeText(capsule.invariant.detail);
    const nodeList = capsule.nodes.map((n) => safeText(n)).join(", ");
    return {
      exitCode: 0,
      message:
        `capsule recorded result="${status}" — invariant ${invName} (${invDetail}).\n` +
        `  seed=${safeText(capsule.seed)}, nodes=[${nodeList}], ${capsule.trace.events.length} events.\n` +
        `Reproduction needs the system-under-test. Re-run with a scenario module:\n` +
        `  $ chronos replay ${safeText(capsulePath)} <path/to/scenario.{js,ts}>\n` +
        `where the module exports { body, netFactory? } (and optional nodes/network/chaos).`,
      reproduced: false,
    };
  }

  let scenario: ScenarioModule;
  try {
    scenario = await loadScenario(scenarioPath);
  } catch (e) {
    return {
      exitCode: 2,
      message:
        `could not import scenario "${safeText(scenarioPath)}": ${e instanceof Error ? safeText(e.message) : safeText(String(e))}\n` +
        `Tip: .ts scenarios need a TS-aware runner (vitest/tsx); build to .js or run under tsx.`,
      reproduced: false,
    };
  }

  let run: Awaited<ReturnType<typeof replayCapsule>>;
  try {
    run = await replayCapsule(capsule, scenario.body, scenario.netFactory);
  } catch (error) {
    return {
      exitCode: 2, reproduced: false,
      message: `Scenario execution failed: ${safeText(error instanceof Error ? error.message : error)}`,
    };
  }
  const { reproduced, violation, trace } = run;
  if (json) {
    return {
      exitCode: reproduced ? 0 : 1, reproduced,
      message: JSON.stringify({
        ...recorded, attempted: true, reproduced,
        replay: { result: trace.result, events: trace.events.length, invariant: violation ?? null },
      }, null, 2),
    };
  }
  if (reproduced) {
    return {
      exitCode: 0,
      message:
        `✓ reproduced: invariant "${safeText(violation?.name ?? "<unknown>")}" recurred from seed ${safeText(capsule.seed)}\n` +
        `  the re-run trace is bit-identical to the capsule (${trace.events.length} events match).`,
      reproduced: true,
    };
  }
  const diff = compareEvents(capsule.trace.events, trace.events);
  return {
    exitCode: 1,
    message:
      `✗ could NOT reproduce the violation from seed ${safeText(capsule.seed)}\n` +
      `  re-run violation: ${safeText(violation?.name ?? "<none>")}\n` +
      `  re-run events: ${trace.events.length} (capsule recorded ${capsule.trace.events.length})\n` +
      (diff.exitCode === 1 ? diff.message : "  Events match. Check the invariant, seed, nodes and network configuration."),
    reproduced: false,
  };
}
