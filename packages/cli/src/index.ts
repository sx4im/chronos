#!/usr/bin/env node
// chronos — the @sx4im/chronos-cli bin (§3.4, §4.5, §5.1). A thin argv dispatcher over
// the pure command functions (replay/trace/sweep/open/explain/doctor).
//
// The dispatch itself (`runCommand`) is a PURE async function from argv to a
// result object — no process.exit, no stdout writes — so the CLI surface is
// unit-testable. `main()` is the only impure shell: it writes streams, sets
// process.exitCode, and keeps the process alive while the inspector serves.

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Server } from "node:http";
import { CHRONOS_VERSION } from "@sx4im/chronos-core";
import { traceCommand } from "./trace.js";
import { replayCommand } from "./replay.js";
import { sweepCommand } from "./sweep.js";
import { shrinkCommand } from "./shrink.js";
import { openCommand } from "./open.js";
import { explainCommand } from "./explain.js";
import { doctorCommand } from "./doctor.js";
import { statsCommand } from "./stats.js";
import { checkCommand } from "./check.js";
import { exportCommand } from "./export.js";
import { MAX_SWEEP_SEEDS } from "@sx4im/chronos-vitest/engine";
import { C } from "./ui.js";
import { buildHelpText } from "./help.js";
import { demoCommand } from "./demo.js";
import { diffCommand } from "./diff.js";
import { safeText } from "./sanitize.js";

/** What one invocation produces. `main()` turns this into stream writes and an
 *  exit code; tests assert on it directly. */
export interface RunResult {
  /** Exit code for process.exitCode (undefined → leave unset, i.e. 0). */
  code?: number;
  /** Text destined for stdout. */
  out?: string;
  /** Text destined for stderr (argument errors carry the help text). */
  err?: string;
  /** `chronos open` only: the caller must keep the process alive while this
   *  server runs (and stop it on SIGINT/SIGTERM). */
  server?: Server;
  /** Only the executable may take ownership of the protocol streams. */
  mcp?: { directory?: string };
}

/** Pure-ish dispatcher: argv tail → outcome. Never exits the process. */
export async function runCommand(
  cmd: string | undefined,
  rest: string[],
): Promise<RunResult> {
  if (!cmd || cmd === "help" || [cmd, ...rest].some((arg) => arg === "-h" || arg === "--help")) {
    return { out: buildHelpText() };
  }
  if (cmd === "-v" || cmd === "--version" || cmd === "version") {
    return { out: `CHRONOS v${CHRONOS_VERSION}\n` };
  }

  const json = rest.includes("--json");
  const supportsJson = ["stats", "replay", "sweep"].includes(cmd);
  const usageError = (message: string): RunResult => {
    if (json && supportsJson) {
      return { out: JSON.stringify({ error: safeText(message) }) + "\n", code: 2 };
    }
    return { err: `\n${C.badgeRose(" ERROR ")} ${C.rose(message)}\n\n` + buildHelpText(), code: 2 };
  };
  if (json) {
    if (!supportsJson) {
      return usageError("--json is only available for stats, replay and sweep");
    }
    rest = rest.filter((arg) => arg !== "--json");
  }
  const report = (r: { exitCode: number; message: string }): RunResult => ({
    out: (json && r.exitCode === 2 ? JSON.stringify({ error: safeText(r.message) }) : r.message) + "\n",
    code: r.exitCode,
  });

  switch (cmd) {
    case "mcp": {
      if (rest.length === 0) return { mcp: {} };
      if (rest.length !== 2 || rest[0] !== "--dir" || !rest[1] || rest[1].startsWith("-")) {
        return usageError("mcp accepts only --dir <capsule-directory>");
      }
      return { mcp: { directory: rest[1] } };
    }
    case "demo": {
      if (rest.length && (rest.length !== 1 || rest[0] !== "--open")) {
        return usageError("demo accepts only --open");
      }
      const r = await demoCommand(rest[0] === "--open");
      return { ...report(r), ...(r.server ? { server: r.server } : {}) };
    }
    case "diff": {
      const [a, b] = rest;
      if (!a || !b || rest.length !== 2) return usageError("diff requires two capsule paths");
      return report(await diffCommand(a, b));
    }
    case "doctor": {
      const r = await doctorCommand(rest);
      return { out: r.message + "\n", code: r.exitCode };
    }
    case "replay": {
      const [capsule, scenario] = rest;
      if (!capsule) return usageError("replay requires a <capsule> path");
      if (rest.length > 2) return usageError("replay takes a capsule and optional scenario");
      return report(await replayCommand(capsule, scenario, json));
    }
    case "trace": {
      const [capsule] = rest;
      if (!capsule) return usageError("trace requires a <capsule> path");
      if (rest.length > 1) return usageError("trace takes one capsule path");
      const r = await traceCommand(capsule);
      return { out: r.lines.map((l) => l + "\n").join(""), code: r.exitCode };
    }
    case "sweep": {
      const failOnViolation = rest.includes("--fail-on-violation");
      const [scenario, ...args] = rest.filter((arg) => arg !== "--fail-on-violation");
      if (!scenario) return usageError("sweep requires a <scenario> module path");
      const separate = args[0] === "--seeds";
      if (args.length > (separate ? 2 : 1) || (separate && !args[1])) {
        return usageError("sweep expects a single positive integer seed count");
      }
      const seedsArg = separate ? args[1] : args[0]?.replace(/^--seeds=/, "");
      let seeds: number | undefined;
      if (seedsArg !== undefined) {
        const n = Number(seedsArg);
        if (!/^\d+$/.test(seedsArg) || !Number.isInteger(n) || n <= 0) {
          return usageError("sweep seeds must be a positive integer");
        }
        // `resolveSeeds` materializes the seed list before the first run, so an
        // unbounded count is an out-of-memory abort rather than a long sweep.
        if (n > MAX_SWEEP_SEEDS) {
          return usageError(`sweep seeds must be <= ${MAX_SWEEP_SEEDS} (got ${n})`);
        }
        seeds = n;
      }
      const r = await sweepCommand(scenario, seeds);
      if (r.exitCode === 2) return report(r);
      const code = failOnViolation && r.violating.length > 0 ? 1 : r.exitCode;
      if (json) {
        const out = JSON.stringify({
          runs: r.runs, violating: r.violating.map(String), timedOut: r.timedOut.map(String),
          livenessSkipped: r.livenessSkipped.map(String), firstCapsulePath: r.firstCapsulePath ?? null,
        }, null, 2);
        return { out: out + "\n", code };
      }
      const violating = r.violating.map((s) => `  violating seed: ${s}\n`).join("");
      return { out: r.message + "\n" + violating, code };
    }
    case "shrink": {
      const [capsule, scenario] = rest;
      if (!capsule) return usageError("shrink requires a <capsule> path");
      if (rest.length > 2) return usageError("shrink takes a capsule and optional scenario");
      const r = await shrinkCommand(capsule, scenario);
      return { out: r.message + "\n", code: r.exitCode };
    }
    case "open": {
      const [capsule] = rest;
      if (!capsule) return usageError("open requires a <capsule> path");
      if (rest.length > 1) return usageError("open takes one capsule path");
      const r = await openCommand(capsule, { serve: true });
      return {
        out: r.message + "\n",
        code: r.exitCode,
        ...(r.server !== undefined ? { server: r.server } : {}),
      };
    }
    case "explain": {
      const [capsule] = rest;
      if (!capsule) return usageError("explain requires a <capsule> path");
      if (rest.length > 1) return usageError("explain takes one capsule path");
      const r = await explainCommand(capsule);
      return { out: r.message + "\n", code: r.exitCode };
    }
    case "stats": {
      const [capsule] = rest;
      if (!capsule) return usageError("stats requires a <capsule> path");
      if (rest.length > 1) return usageError("stats takes one capsule path");
      return report(await statsCommand(capsule, json));
    }
    case "check": {
      const r = await checkCommand(rest);
      return { out: r.message + "\n", code: r.exitCode };
    }
    case "export": {
      const [capsule] = rest;
      if (!capsule) return usageError("export requires a <capsule> path");

      let format: "csv" | "markdown" | "md" | undefined;
      let output: string | undefined;
      for (let i = 1; i < rest.length; i++) {
        const arg = rest[i]!;
        const equals = arg.indexOf("=");
        const flag = equals < 0 ? arg : arg.slice(0, equals);
        const value = equals < 0 ? rest[++i] : arg.slice(equals + 1);
        if (!["-f", "--format", "-o", "--output"].includes(flag)) {
          return usageError(`unknown export option "${safeText(flag)}"`);
        }
        if (!value || (equals < 0 && value.startsWith("-"))) {
          return usageError(`${flag} requires a value`);
        }
        if (flag === "-f" || flag === "--format") {
          if (format !== undefined) return usageError("specify only one export format");
          if (value !== "csv" && value !== "markdown" && value !== "md") {
            return usageError("export format must be markdown, md or csv");
          }
          format = value;
        } else {
          if (output !== undefined) return usageError("specify only one export destination");
          output = value;
        }
      }

      const r = await exportCommand(capsule, { format, output });
      return { out: r.message + "\n", code: r.exitCode };
    }
    default:
      return usageError(`unknown command "${safeText(cmd)}"`);
  }
}

async function main(): Promise<void> {
  const [, , cmd, ...rest] = process.argv;
  const r = await runCommand(cmd, rest);
  if (r.mcp) {
    // Reserve stdout for the protocol, and avoid loading the SDK on other commands.
    const { serveMcp } = await import("./mcp/server.js");
    return serveMcp(r.mcp.directory);
  }
  if (r.out !== undefined) process.stdout.write(r.out);
  if (r.err !== undefined) process.stderr.write(r.err);
  if (r.code !== undefined) process.exitCode = r.code;
  // Keep the process alive while the inspector is served; stop cleanly on signal.
  if (r.server) {
    const stop = (): void => {
      r.server?.close();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  }
}

function isEntrypoint(): boolean {
  const arg1 = process.argv[1];
  if (!arg1) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(arg1)).href;
  } catch {
    return import.meta.url === pathToFileURL(arg1).href;
  }
}

if (isEntrypoint()) {
  void main().catch((e) => {
    process.stderr.write(`chronos: ${safeText(e instanceof Error ? e.message : e)}\n`);
    process.exitCode = 1;
  });
}
