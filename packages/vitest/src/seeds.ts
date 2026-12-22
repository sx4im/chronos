import type { SimTestOptions } from "./types.js";

/** Counts are materialized before simulation. Match the CLI's allocation cap. */
export const MAX_SWEEP_SEEDS = 1_000_000;
export const DECIMAL_SEED = /^-?\d{1,100}$/;

export function resolveSeeds(opts: SimTestOptions): bigint[] {
  const forced = process.env.CHRONOS_SEED;
  if (forced !== undefined && forced !== "") {
    if (!DECIMAL_SEED.test(forced)) {
      throw new Error("CHRONOS_SEED must be a decimal integer of at most 100 digits");
    }
    return [BigInt(forced)];
  }
  if (Array.isArray(opts.seeds)) {
    if (opts.seeds.length === 0) throw new Error("seeds must contain at least one seed");
    return Array.from(opts.seeds, (seed) => {
      if (!DECIMAL_SEED.test(String(seed))) {
        throw new Error("each seed must be a decimal integer of at most 100 digits");
      }
      return BigInt(seed);
    });
  }

  let count = opts.seeds;
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error("seeds must be a positive integer or a non-empty array");
  }
  // CI may select a deterministic prefix. Explicit arrays and forced seeds
  // retain priority over this count-only setting.
  const cap = process.env.CHRONOS_MAX_SEEDS;
  if (cap !== undefined && cap !== "") {
    if (!/^\d+$/.test(cap) || !Number.isSafeInteger(Number(cap)) || Number(cap) < 1) {
      throw new Error("CHRONOS_MAX_SEEDS must be a positive decimal integer");
    }
    count = Math.min(count, Number(cap));
  }
  if (count > MAX_SWEEP_SEEDS) throw new Error(`seeds must be <= ${MAX_SWEEP_SEEDS}`);
  return Array.from({ length: count }, (_, index) => BigInt(index));
}
