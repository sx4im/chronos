// chronos check — static analysis tool for DST (determinism) compliance.

import { readdir, readFile, lstat, stat } from "node:fs/promises";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { CHRONOS_VERSION } from "@sx4im/chronos-core";
import { C, drawBox, renderTopBanner } from "./ui.js";

export interface CheckResult {
  exitCode: number;
  message: string;
}

const IGNORE_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  ".git",
  ".chronos",
  ".github",
  "docs",
  "docs-site",
  "test",
  "tests",
  "coverage",
  ".next",
  ".vitepress",
  ".turbo",
]);

// Chronos's own files that legitimately touch real time, matched by ABSOLUTE
// path: a basename match would also skip a user's own `scheduler.ts`. Resolved
// from this module (packages/cli/{src,dist}) to the sibling packages dir.
const PACKAGES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const IGNORE_FILES = new Set(
  [
    "core/src/scheduler.ts", // owns the blessed setImmediate barrier
    "core/src/real.ts",      // owns real-time bindings
    "core/src/strict.ts",    // installs the guards themselves
    "cli/src/check.ts",      // owns the rules themselves
    "cli/src/explain.ts",    // CLI harness: real HTTP + abort timeout (not simulated)
    "cli/src/open.ts",       // CLI harness: real HTTP server (not simulated)
  ].map((p) => resolve(PACKAGES_DIR, p)),
);

/** A bare or global-object call to a timer function — but not a method call
 *  such as `env.setTimeout(`, which is the DI-compliant fix being suggested. */
function timerCall(name: string): RegExp {
  return new RegExp(String.raw`(?:\b(?:globalThis|window|self|global)\.|(?<![\w$.]))${name}\s*\(`, "g");
}

// Rule definition
interface Rule {
  name: string;
  regex: RegExp;
  suggestion: string;
}

const RULES: Rule[] = [
  {
    name: "Math.random()",
    regex: /\bMath\.random\s*\(/g,
    suggestion: "Use simulator's RNG: rng.nextFloat() or env.random()",
  },
  {
    name: "Date.now()",
    regex: /\bDate\.now\s*\(/g,
    suggestion: "Use virtual clock: env.now()",
  },
  {
    name: "new Date() (wall-clock)",
    regex: /\bnew\s+Date\s*\(\s*\)/g,
    suggestion: "Use virtual clock: new Date(env.now())",
  },
  {
    name: "performance.now()",
    regex: /\bperformance\.now\s*\(/g,
    suggestion: "Use virtual clock: env.now()",
  },
  {
    name: "process.hrtime()",
    regex: /\bprocess\.hrtime(\.bigint)?\s*\(/g,
    suggestion: "Use virtual clock: env.now()",
  },
  {
    name: "setInterval()",
    regex: timerCall("setInterval"),
    suggestion: "Use recursive env.setTimeout() or scheduled events",
  },
  {
    name: "setTimeout()",
    regex: timerCall("setTimeout"),
    suggestion: "Use simulator's clock: env.setTimeout()",
  },
  {
    name: "setImmediate()",
    regex: timerCall("setImmediate"),
    suggestion: "Use simulator's clock: env.sleep(0) or env.setTimeout(cb, 0)",
  },
  {
    name: "clearTimeout()",
    regex: timerCall("clearTimeout"),
    suggestion: "Use simulator's timer handle: handle.cancel()",
  },
  {
    name: "clearInterval()",
    regex: timerCall("clearInterval"),
    suggestion: "Use simulator's timer handle: handle.cancel()",
  },
  {
    name: "clearImmediate()",
    regex: timerCall("clearImmediate"),
    suggestion: "Use simulator's timer handle: handle.cancel()",
  },
];

/** Recursion depth cap. A source tree is never this deep; a pathological one is
 *  either a mistake or an attempt to blow the stack. */
const MAX_DEPTH = 32;

/** Walk a directory for scannable source files.
 *
 *  Uses `lstat`, not `stat`, and skips symlinks. `stat` follows links, so a
 *  single `ln -s .. loop` inside a scanned tree made the walk recurse forever —
 *  `chronos check` (and therefore `chronos doctor`, which calls it) would hang
 *  or die of stack exhaustion on a perfectly ordinary repo containing a symlink
 *  cycle. Skipping links also keeps the scan inside the tree the user named
 *  rather than following a link out to somewhere they did not ask about. */
async function getFiles(dir: string, depth = 0): Promise<string[]> {
  if (depth > MAX_DEPTH) return [];
  const results: string[] = [];
  const list = await readdir(dir).catch(() => [] as string[]);
  for (const file of list) {
    if (IGNORE_DIRS.has(file)) continue;
    const path = join(dir, file);
    const s = await lstat(path).catch(() => null);
    if (!s || s.isSymbolicLink()) continue;
    if (s.isDirectory()) {
      results.push(...(await getFiles(path, depth + 1)));
    } else if (s.isFile()) {
      if (
        /\.(ts|tsx|js|jsx|mjs)$/.test(file) &&
        !/\.test\./.test(file) &&
        !/\.spec\./.test(file) &&
        !IGNORE_FILES.has(path)
      ) {
        results.push(path);
      }
    }
  }
  return results;
}

export async function checkCommand(paths: string[] = []): Promise<CheckResult> {
  let filesToScan: string[] = [];

  if (paths.length > 0) {
    for (const p of paths) {
      const resolved = resolve(p);
      const s = await stat(resolved).catch(() => null);
      if (!s) continue;
      if (s.isDirectory()) {
        filesToScan.push(...(await getFiles(resolved)));
      } else if (s.isFile()) {
        filesToScan.push(resolved);
      }
    }
  } else {
    // Default: scan src, lib, app, packages, or examples
    const cwd = process.cwd();
    const candidateDirs = ["src", "lib", "app", "packages", "examples"];
    let foundDir = false;
    for (const d of candidateDirs) {
      const p = join(cwd, d);
      const s = await stat(p).catch(() => null);
      if (s && s.isDirectory()) {
        filesToScan.push(...(await getFiles(p)));
        foundDir = true;
      }
    }
    if (!foundDir) {
      filesToScan.push(...(await getFiles(cwd)));
    }
  }

  // Filter out duplicate paths
  filesToScan = Array.from(new Set(filesToScan));

  interface Finding {
    file: string;
    line: number;
    col: number;
    rule: string;
    text: string;
    suggestion: string;
  }

  const findings: Finding[] = [];

  for (const file of filesToScan) {
    const code = await readFile(file, "utf8").catch(() => "");
    const lines = code.split("\n");

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i]!;
      const trimmed = lineText.trim();

      // Ignore comments or disabled lines
      if (
        trimmed.startsWith("//") ||
        trimmed.startsWith("/*") ||
        trimmed.startsWith("*") ||
        lineText.includes("chronos-disable-check")
      ) {
        continue;
      }

      for (const rule of RULES) {
        rule.regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = rule.regex.exec(lineText)) !== null) {
          // Truncate code snippet to 45 chars max so it fits cleanly inside terminal boxes
          let snippet = trimmed;
          if (snippet.length > 45) {
            snippet = snippet.slice(0, 42) + "...";
          }

          findings.push({
            file,
            line: i + 1,
            col: match.index + 1,
            rule: rule.name,
            text: snippet,
            suggestion: rule.suggestion,
          });
        }
      }
    }
  }

  const lines: string[] = [];
  const cleanMessage = findings.length === 0;

  if (cleanMessage) {
    lines.push(
      `${C.emerald("✔")} No non-deterministic globals detected!`,
      `  Scanned ${filesToScan.length} source files recursively.`,
      `  All code adheres to the Chronos Dependency Injection contract.`,
    );
  } else {
    lines.push(
      `${C.rose("✖")} Detected ${findings.length} potential DST compliance issues in ${Object.keys(groupByFile(findings)).length} file(s):`,
      "",
    );

    const byFile = groupByFile(findings);

    for (const [file, fileFindings] of Object.entries(byFile)) {
      const relPath = relative(process.cwd(), file);
      lines.push(`${C.bold(relPath)}:`);
      for (const f of fileFindings) {
        lines.push(
          `  ${C.muted(`L${f.line}:${f.col}`)} ${C.rose(f.rule)} used`,
          `    ${C.slate("Code:")}       ${f.text}`,
          `    ${C.emerald("Fix:")}        ${f.suggestion}`,
        );
      }
      lines.push("");
    }
    lines.pop(); // remove trailing empty line
  }

  const title = `${C.indigo("CHRONOS STATIC DST CHECKER")} ${C.muted(`v${CHRONOS_VERSION}`)}`;

  return {
    exitCode: cleanMessage ? 0 : 1,
    message: renderTopBanner() + drawBox(title, lines),
  };
}

function groupByFile(findings: { file: string; line: number; col: number; rule: string; text: string; suggestion: string }[]) {
  const byFile: Record<string, typeof findings> = {};
  for (const f of findings) {
    byFile[f.file] = byFile[f.file] ?? [];
    byFile[f.file]!.push(f);
  }
  return byFile;
}
