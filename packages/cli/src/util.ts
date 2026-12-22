// Shared path helpers for the @sx4im/chronos-cli commands.

import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { InvalidCapsule } from "@sx4im/chronos-vitest/engine";
import { safeText } from "./sanitize.js";

/** Resolve a filesystem path to a `file://` URL for dynamic import; reject non-file schemes. */
export function toFileUrl(p: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(p)) {
    const colonIdx = p.indexOf(":");
    if (colonIdx !== 1) {
      if (!/^file:/i.test(p)) {
        const scheme = p.slice(0, colonIdx);
        throw new Error(
          `scenario URL must be a local file path (scheme ${scheme}: is not allowed; pass an absolute or cwd-relative filesystem path)`,
        );
      }
      return p;
    }
  }
  const abs = isAbsolute(p) ? p : resolve(process.cwd(), p);
  return pathToFileURL(abs).href;
}

export class CapsulePathRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CapsulePathRefused";
  }
}

/** Resolve symlinks on existing paths or on the nearest existing ancestor directory. */
function canonicalPath(p: string, depth = 0): string {
  if (depth > 16) return p;
  try {
    return realpathSync(p);
  } catch {
    try {
      if (lstatSync(p).isSymbolicLink()) {
        const target = resolve(dirname(p), readlinkSync(p));
        return canonicalPath(target, depth + 1);
      }
    } catch {
      /* path does not exist yet */
    }
    const parent = dirname(p);
    if (parent === p) return p;
    return join(canonicalPath(parent, depth + 1), basename(p));
  }
}

/** True when a `path.relative` result points outside its base. Only a whole
 *  `..` segment escapes — `..foo` is an ordinary name inside the base. */
export function escapesBase(rel: string): boolean {
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

function isWithinRoots(abs: string, roots: string[], realTarget = canonicalPath(abs)): boolean {
  return roots.some((r) => {
    // A configured directory may itself be an alias (e.g. /var on macOS).
    // Accept the original spelling or a canonical path printed by the CLI.
    const root = canonicalPath(r);
    const inside = !escapesBase(relative(r, abs)) || !escapesBase(relative(root, abs));
    return inside && !escapesBase(relative(root, realTarget));
  });
}

export function resolveCapsulePath(p: string, mode: "read" | "write" = "read"): string {
  const abs = isAbsolute(p) ? p : resolve(process.cwd(), p);
  // Pass the verified target to the no-follow reader. Keep the original
  // output path so export can explicitly refuse writes through a link.
  const realTarget = canonicalPath(abs);
  const target = mode === "read" ? realTarget : abs;
  if (process.env.CHRONOS_ALLOW_OUTSIDE_CAPSULES === "1") return target;
  const roots: string[] = [process.cwd()];
  if (process.env.CHRONOS_DIR) roots.push(resolve(process.env.CHRONOS_DIR));
  if (process.env.CHRONOS_CAPSULE_DIR) roots.push(resolve(process.env.CHRONOS_CAPSULE_DIR));
  if (!isWithinRoots(abs, roots, realTarget)) {
    throw new CapsulePathRefused(
      `capsule path is outside the allowed directories (cwd, CHRONOS_DIR, CHRONOS_CAPSULE_DIR). ` +
        `Set CHRONOS_ALLOW_OUTSIDE_CAPSULES=1 to allow it. Refused: ${safeBasename(abs)}`,
    );
  }
  return target;
}

export function resolveScenarioPath(p: string): string {
  const abs = isAbsolute(p) ? p : resolve(process.cwd(), p);
  // Permission to inspect a JSON file does not grant permission to import code.
  if (process.env.CHRONOS_ALLOW_OUTSIDE_SCENARIOS === "1") return abs;
  const roots: string[] = [process.cwd()];
  if (process.env.CHRONOS_DIR) roots.push(resolve(process.env.CHRONOS_DIR));
  if (!isWithinRoots(abs, roots)) {
    throw new CapsulePathRefused(
      `scenario path is outside the allowed directories (cwd, CHRONOS_DIR). ` +
        `Set CHRONOS_ALLOW_OUTSIDE_SCENARIOS=1 only for trusted code. Refused: ${safeBasename(abs)}`,
    );
  }
  return abs;
}

export function safeBasename(p: string): string {
  const base = p.split(/[/\\]/).pop()?.trim();
  return safeText(base ?? "") || "<capsule>";
}

export class ScenarioExportError extends Error {}

/** A dynamic import can include absolute paths, source lines or module-defined
 * errors. Only repeat messages created by the CLI. */
export function scenarioImportError(path: string, error: unknown): string {
  const prefix = `could not import scenario "${safeBasename(path)}": `;
  if (error instanceof CapsulePathRefused || error instanceof ScenarioExportError)
    return prefix + error.message;
  const code = (error as { code?: string } | null)?.code;
  if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND" || code === "ENOENT")
    return prefix + "file or imported dependency not found";
  if (code === "ERR_UNKNOWN_FILE_EXTENSION" || /\.[cm]?ts$/i.test(path))
    return prefix + "check the module or compile the TypeScript scenario to JavaScript";
  return prefix + "check the module syntax, imports and initialization";
}

export function capsuleReadError(p: string, e: unknown): string {
  const base = safeBasename(p);
  if (e instanceof CapsulePathRefused) return `could not read capsule "${base}": ${e.message}`;
  if (e instanceof InvalidCapsule) return `could not read capsule "${base}": ${e.message}`;
  const code = (e as { code?: string } | null)?.code;
  if (code === "ENOENT") return `could not read capsule "${base}": file not found`;
  return `could not read capsule "${base}": unreadable or not accessible`;
}
