import { describe, it, expect } from "vitest";
import type { NetworkContext, NetworkFactory } from "@sx4im/chronos-core";
import { SimNetwork } from "@sx4im/chronos-net";
import { simTest, runSimTest, executeScenario } from "@sx4im/chronos-vitest";
import { buildSimulator } from "@sx4im/chronos-vitest/engine";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TokenBucket } from "./limiter.js";
import {
  LIMITER_MAX_STEPS,
  LIMITER_OPTIONS,
  buildLimiter,
  limiterChaos,
  limiterNetFactory,
  limiterSafetyBody,
  makeLimiterBody,
  registerLimiterInvariants,
  type LimiterWorld,
} from "./harness.js";

const dir = (): string => mkdtempSync(join(tmpdir(), "chronos-rate-limiter-"));

const quietNet: NetworkFactory = (ctx: NetworkContext) =>
  new SimNetwork({ ...ctx, config: { minLatency: 1, maxLatency: 1, dropProb: 0, dupProb: 0 } });

const dupNet: NetworkFactory = (ctx: NetworkContext) =>
  new SimNetwork({ ...ctx, config: { minLatency: 1, maxLatency: 30, dropProb: 0, dupProb: 0.5 } });

describe("TokenBucket", () => {
  it("allows a full burst, then refills with time", () => {
    const b = new TokenBucket(3, 10, 0); // 3 burst, 1 token per 100 ms
    expect([b.tryTake(0), b.tryTake(0), b.tryTake(0), b.tryTake(0)]).toEqual([true, true, true, false]);
    expect(b.tryTake(99)).toBe(false);
    expect(b.tryTake(100)).toBe(true);
    expect(b.tryTake(10_000)).toBe(true);
    expect(b.tokens).toBe(2); // capped at capacity before the take
  });

  it("ignores a clock reading from the past instead of refilling twice", () => {
    const b = new TokenBucket(1, 10, 0);
    expect(b.tryTake(100)).toBe(true);
    expect(b.tryTake(50)).toBe(false);
    expect(b.tryTake(100)).toBe(false);
  });
});

describe("rate-limiter — token bucket under Chronos", () => {
  simTest(
    "bound holds for concurrent skewed clients (50 seeds, drops + duplicates)",
    { seeds: 50, nodes: 5, netFactory: limiterNetFactory, maxSteps: LIMITER_MAX_STEPS, chronosDir: dir() },
    limiterSafetyBody,
  );

  simTest(
    "a duplicated request is never charged twice (50 seeds, 50% duplicates)",
    { seeds: 50, nodes: 4, netFactory: dupNet, maxSteps: LIMITER_MAX_STEPS, chronosDir: dir() },
    limiterSafetyBody,
  );

  it("sweeps 500 seeds under network chaos and finds no violator", { timeout: 120_000 }, async () => {
    const out = await runSimTest(
      {
        seeds: 500,
        nodes: 5,
        netFactory: limiterNetFactory,
        chaos: limiterChaos,
        maxSteps: LIMITER_MAX_STEPS,
        chronosDir: dir(),
      },
      limiterSafetyBody,
    );
    expect(out.violated).toBe(false);
    expect(out.capsulePath).toBeUndefined();
  });

  it("admits exactly one burst, then only what the refill paid for", async () => {
    const sim = buildSimulator(
      { seeds: 1, nodes: ["limiter", "client-a", "client-b"], netFactory: quietNet, maxSteps: LIMITER_MAX_STEPS },
      3n,
    );
    let world!: LimiterWorld;
    const { violation } = await executeScenario(sim, (s) => {
      world = buildLimiter(s, {}, { minGapMs: 0, maxGapMs: 0, requests: 25 });
      registerLimiterInvariants(world, LIMITER_OPTIONS);
      const [a, b] = world.clients;
      a!.start();
      // 600 ms later the bucket has refilled 20/s * 0.6 s = 12 tokens, capped at 10.
      b!.env.setTimeout(() => b!.start(), 600);
    });
    expect(violation).toBeUndefined();
    const [a, b] = world.clients;
    expect(a!.allowed).toBe(10);
    expect(a!.denied).toBe(15);
    expect(b!.allowed).toBe(10);
    expect(b!.denied).toBe(15);
    expect(world.limiter.admissions).toHaveLength(20);
  });

  it("catches the classic bug: refilling from the client's skewed clock", async () => {
    const out = await runSimTest(
      {
        seeds: 100,
        nodes: 5,
        netFactory: limiterNetFactory,
        maxSteps: LIMITER_MAX_STEPS,
        chronosDir: dir(),
      },
      makeLimiterBody({ trustClientClock: true }),
    );
    expect(out.violated).toBe(true);
    expect(out.invariant?.name).toBe("rate-limiter: admissions stay within the token-bucket bound");
    expect(out.capsulePath).toBeDefined();
  });

  it("is deterministic: the same seed yields a bit-identical trace", async () => {
    const opts = {
      seeds: 1,
      nodes: 5,
      netFactory: limiterNetFactory,
      chaos: limiterChaos,
      maxSteps: LIMITER_MAX_STEPS,
    } as const;
    const runOnce = async (seed: bigint) => {
      const sim = buildSimulator(opts, seed);
      await executeScenario(sim, limiterSafetyBody);
      return sim.trace.events;
    };
    expect(await runOnce(11n)).toEqual(await runOnce(11n));
  });
});
