// Simulation-only test doubles. Never substitute seeded bytes for a host's
// randomness while it is awaiting a scenario, or in the production adapter.
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { types } from "node:util";
import type { SimEnv } from "./env.js";
import type { StrictLevel } from "./strict.js";

export const nativeRandomBytes = crypto.randomBytes;
export const nativeRandomUUID = crypto.randomUUID;

const scope = new AsyncLocalStorage<symbol | undefined>();

function fill(env: SimEnv, value: unknown, offset: unknown = 0, size?: unknown) {
  const view = types.isAnyArrayBuffer(value) ? new Uint8Array(value) : value;
  if (!ArrayBuffer.isView(view)) throw new TypeError("Expected a buffer or view");
  const width = types.isTypedArray(view) ? view.BYTES_PER_ELEMENT : 1;
  const length = view.byteLength / width;
  if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > length)
    throw new RangeError("Invalid offset");
  const count = size === undefined ? length - offset : size;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > length - offset)
    throw new RangeError("Invalid size");
  const bytes = new Uint8Array(view.buffer, view.byteOffset + offset * width, count * width);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(env.random() * 256);
  return value;
}

export function guardCrypto(
  env: SimEnv,
  level: StrictLevel,
  patch: (target: object, key: string, value: unknown) => void,
  undo: (() => void)[],
  thrown: (name: string) => () => never,
): void {
  const previous = scope.getStore();
  const current = Symbol();
  let restored = false;
  scope.enterWith(current);
  // Run after the original descriptors have been put back. Even captured
  // wrappers must stop routing when the guard has been released.
  undo.push(() => {
    restored = true;
    if (scope.getStore() === current) scope.enterWith(previous);
    syncBuiltinESMExports();
  });

  function guard(target: object, key: string, mock?: (...args: unknown[]) => unknown) {
    const original: unknown = Reflect.get(target, key);
    if (typeof original !== "function") return;
    const reject = thrown(`crypto.${key}`);
    patch(target, key, function (this: unknown, ...args: unknown[]) {
      if (restored || scope.getStore() !== current) return Reflect.apply(original, this, args);
      if (level === "throw" || !mock) return reject();
      return mock(...args);
    });
  }

  guard(crypto, "randomUUID", () => env.uuid());
  guard(crypto, "randomBytes", (size, callback) => {
    if (callback !== undefined) return thrown("crypto.randomBytes(callback)")();
    if (typeof size !== "number" || !Number.isInteger(size) || size < 0)
      throw new RangeError("Invalid byte count");
    return fill(env, Buffer.alloc(size));
  });
  guard(crypto, "randomFillSync", (view, offset, size) => fill(env, view, offset, size));
  // Unsupported asynchronous or time-based calls must never fall back to
  // native entropy in a simulation.
  for (const name of ["randomFill", "randomInt", "randomUUIDv7"]) guard(crypto, name);
  // Node's non-writable crypto.getRandomValues delegates to Web Crypto.
  for (const web of new Set([crypto.webcrypto, globalThis.crypto])) {
    if (!web) continue;
    guard(web, "randomUUID", () => env.uuid());
    guard(web, "getRandomValues", (view) => {
      if (!types.isTypedArray(view) || Object.prototype.toString.call(view).startsWith("[object Float"))
        throw new TypeError("Expected an integer typed array");
      if (view.byteLength > 65_536) throw new RangeError("Web Crypto quota exceeded");
      return fill(env, view);
    });
  }
  // Keep named ESM imports in sync with the default node:crypto export.
  syncBuiltinESMExports();
}
