import { isDeepStrictEqual } from "node:util";
import type { TraceEvent } from "@sx4im/chronos-core";
import { readCapsule } from "@sx4im/chronos-vitest/engine";
import { capsuleReadError, resolveCapsulePath } from "./util.js";
import { safeText } from "./sanitize.js";

export interface DiffResult {
  exitCode: 0 | 1 | 2;
  message: string;
  firstDifference?: number;
}

function field(value: unknown): string {
  return value === undefined ? "(absent)" : safeText(JSON.stringify(value), 180);
}

/** Compare events in order. The capsule seed and config may differ by design. */
export function compareEvents(a: TraceEvent[], b: TraceEvent[]): DiffResult {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const left = a[i];
    const right = b[i];
    if (isDeepStrictEqual(left, right)) continue;
    const describe = (ev?: TraceEvent) => ev ? `${ev.kind} at ${ev.t} ms` : "end of trace";
    const lines = [`Event #${i}: A = ${describe(left)}, B = ${describe(right)}`];
    if (left && right) {
      const fields = new Set([...Object.keys(left), ...Object.keys(right)]);
      for (const key of fields) {
        const l = Object.hasOwn(left, key) ? Reflect.get(left, key) : undefined;
        const r = Object.hasOwn(right, key) ? Reflect.get(right, key) : undefined;
        if (!isDeepStrictEqual(l, r)) {
          lines.push(`  ${safeText(key)}: ${field(l)} → ${field(r)}`);
          if (lines.length >= 16) break;
        }
      }
    }
    return { exitCode: 1, firstDifference: i, message: lines.join("\n") };
  }
  return { exitCode: 0, message: `✔ Traces are bit-for-bit identical (${a.length} events compared)` };
}

export async function diffCommand(pathA: string, pathB: string): Promise<DiffResult> {
  let path = pathA;
  try {
    const a = await readCapsule(resolveCapsulePath(path));
    path = pathB;
    const b = await readCapsule(resolveCapsulePath(path));
    return compareEvents(a.trace.events, b.trace.events);
  } catch (error) {
    return { exitCode: 2, message: capsuleReadError(path, error) };
  }
}
