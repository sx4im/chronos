// Rate-limiter harness: network and chaos configs, the safety invariants, and
// the shared simTest body. Kept apart from limiter.ts so the limiter stays a
// pure `env`-only module.

import type { NetworkContext, NetworkFactory, Simulator } from "@sx4im/chronos-core";
import { SimNetwork } from "@sx4im/chronos-net";
import type { SimTestBody } from "@sx4im/chronos-vitest";
import { expectInvariant } from "@sx4im/chronos-vitest";
import {
  RateLimitedClient,
  RateLimiter,
  type Admission,
  type ClientOptions,
  type RateLimiterOptions,
} from "./limiter.js";

export const API_KEY = "tenant-42";
export const LIMITER_MAX_STEPS = 20_000;

/** 10-request burst, then 20 requests per second sustained. */
export const LIMITER_OPTIONS: RateLimiterOptions = { capacity: 10, refillPerSec: 20 };

export const CLIENT_OPTIONS: Omit<ClientOptions, "skewMs"> = {
  key: API_KEY,
  requests: 40,
  minGapMs: 5,
  maxGapMs: 40,
  retryMs: 50,
  maxRetries: 3,
};

/** Each client's clock is off by up to this much, either way. */
export const MAX_SKEW_MS = 400;

// Latency 1–30 virtual ms, 5% drops (clients retry with the same reqId) and
// 10% duplicates (the limiter must not charge twice for one request).
export const limiterNetFactory: NetworkFactory = (ctx: NetworkContext) =>
  new SimNetwork({
    ...ctx,
    config: { minLatency: 1, maxLatency: 30, dropProb: 0.05, dupProb: 0.1 },
  });

export const limiterChaos = {
  partitionProb: 0.03,
  crashProb: 0.01,
  restartProb: 0.1,
  maxPartitionMs: 150,
  maxCrashFraction: 0.34,
} as const;

export interface LimiterWorld {
  limiter: RateLimiter;
  clients: RateLimitedClient[];
}

/** Node 0 is the limiter; every other node is a client with its own clock skew. */
export function buildLimiter(
  sim: Simulator,
  limiterOverrides: Partial<RateLimiterOptions> = {},
  clientOverrides: Partial<ClientOptions> = {},
): LimiterWorld {
  const [limiterNode, ...clientNodes] = sim.nodes;
  if (limiterNode === undefined) throw new Error("rate-limiter needs at least one node");
  const limiter = new RateLimiter(limiterNode.env, { ...LIMITER_OPTIONS, ...limiterOverrides });
  const clients = clientNodes.map((n) => {
    const skewMs = Math.round((n.env.random() * 2 - 1) * MAX_SKEW_MS);
    return new RateLimitedClient(n.env, limiterNode.id, {
      ...CLIENT_OPTIONS,
      skewMs,
      ...clientOverrides,
    });
  });
  return { limiter, clients };
}

/**
 * Token-bucket bound, checked on the limiter's own clock: for any two
 * admissions i < j of the same key, the admissions from i to j inclusive can
 * be at most `capacity + (t_j - t_i) * refillPerSec / 1000`. A full bucket
 * plus whatever real time refilled since, and not one request more.
 *
 * Returns a checker that only looks at admissions it has not seen yet, so the
 * per-step cost stays linear in the number of admissions.
 */
export function tokenBucketBound(
  admissions: readonly Admission[],
  opts: RateLimiterOptions,
): () => boolean {
  const byKey = new Map<string, number[]>();
  let seen = 0;
  return () => {
    for (; seen < admissions.length; seen++) {
      const a = admissions[seen]!;
      const times = byKey.get(a.key) ?? [];
      times.push(a.at);
      byKey.set(a.key, times);
      const j = times.length - 1;
      for (let i = 0; i < j; i++) {
        const count = j - i + 1;
        const allowed = opts.capacity + ((a.at - times[i]!) * opts.refillPerSec) / 1000;
        if (count > allowed + 1e-9) {
          throw new Error(
            `${count} requests for ${a.key} admitted between t=${times[i]} and t=${a.at}; ` +
              `the bucket allows at most ${allowed.toFixed(2)}`,
          );
        }
      }
    }
    return true;
  };
}

/** Each (client, reqId) is admitted at most once, however often it arrives.
 *  Incremental, like `tokenBucketBound`. */
export function chargedOnce(admissions: readonly Admission[]): () => boolean {
  const ids = new Set<string>();
  let seen = 0;
  return () => {
    for (; seen < admissions.length; seen++) {
      const a = admissions[seen]!;
      const id = `${a.from}#${a.reqId}`;
      if (ids.has(id)) throw new Error(`request ${id} was admitted twice`);
      ids.add(id);
    }
    return true;
  };
}

export function registerLimiterInvariants(world: LimiterWorld, opts: RateLimiterOptions): void {
  const bound = tokenBucketBound(world.limiter.admissions, opts);
  expectInvariant("rate-limiter: admissions stay within the token-bucket bound", (_w) => bound());
  const once = chargedOnce(world.limiter.admissions);
  expectInvariant("rate-limiter: a request is charged at most once", (_w) => once());
  expectInvariant("rate-limiter: bucket level stays within [0, capacity]", (_w) => {
    for (const [key, b] of world.limiter.buckets) {
      if (b.tokens < 0 || b.tokens > b.capacity) {
        throw new Error(`bucket ${key} holds ${b.tokens} tokens (capacity ${b.capacity})`);
      }
    }
    return true;
  });
}

export function makeLimiterBody(limiterOverrides: Partial<RateLimiterOptions> = {}): SimTestBody {
  return (sim) => {
    const world = buildLimiter(sim, limiterOverrides);
    registerLimiterInvariants(world, { ...LIMITER_OPTIONS, ...limiterOverrides });
    for (const c of world.clients) c.start();
  };
}

export const limiterSafetyBody: SimTestBody = makeLimiterBody();
