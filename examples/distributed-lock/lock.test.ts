import { describe, it, expect } from "vitest";
import type { NetworkContext, NetworkFactory, Simulator } from "@sx4im/chronos-core";
import { SimNetwork } from "@sx4im/chronos-net";
import { simTest, runSimTest, executeScenario } from "@sx4im/chronos-vitest";
import { buildSimulator } from "@sx4im/chronos-vitest/engine";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOCK_MAX_STEPS,
  LOCK_TTL,
  buildLock,
  delayRenewals,
  lockChaos,
  lockNetFactory,
  lockSafetyBody,
  makeLockBody,
  registerLockInvariants,
  type LockWorld,
} from "./harness.js";

const dir = (): string => mkdtempSync(join(tmpdir(), "chronos-lock-"));

// Reliable, low-latency network for the directed scenarios: the only fault is
// the one each test injects on purpose.
const quietNet: NetworkFactory = (ctx: NetworkContext) =>
  new SimNetwork({ ...ctx, config: { minLatency: 1, maxLatency: 5, dropProb: 0, dupProb: 0 } });

const NODES = ["coordinator", "client-a", "client-b"];

/**
 * client-a starts at once and takes the lock; at t=40 `disrupt` cuts it off
 * and client-b starts competing. Returns the world once the run drains.
 */
async function directed(
  netFactory: NetworkFactory,
  disrupt: (sim: Simulator) => void,
): Promise<{ world: LockWorld; violation?: { name: string; detail: string } }> {
  const sim = buildSimulator({ seeds: 1, nodes: NODES, netFactory, maxSteps: LOCK_MAX_STEPS }, 7n);
  let world!: LockWorld;
  const { violation } = await executeScenario(sim, (s) => {
    world = buildLock(s, { rounds: 1, holdMs: 400 });
    registerLockInvariants(world);
    const [a, b] = world.clients;
    a!.start();
    b!.env.setTimeout(() => {
      disrupt(s);
      b!.start();
    }, 40);
  });
  return violation === undefined ? { world } : { world, violation };
}

function expectHandOff(world: LockWorld): void {
  const [first, second] = world.coordinator.grants;
  expect(first?.holder).toBe("client-a");
  expect(second?.holder).toBe("client-b");
  // client-b only got the lock once client-a's lease had run out.
  expect(second!.grantedAt).toBeGreaterThanOrEqual(first!.expiresAt);
  expect(second!.leaseId).toBeGreaterThan(first!.leaseId);
  expect(world.clients[1]!.completedRounds).toBe(1);
}

describe("distributed-lock — lease safety under Chronos", () => {
  simTest(
    "mutual exclusion holds (50 seeds, latency + drops + duplicates)",
    { seeds: 50, nodes: 4, netFactory: lockNetFactory, maxSteps: LOCK_MAX_STEPS, chronosDir: dir() },
    lockSafetyBody,
  );

  simTest(
    "mutual exclusion holds (50 seeds, partitions + crashes)",
    {
      seeds: 50,
      nodes: 5,
      netFactory: lockNetFactory,
      chaos: lockChaos,
      maxSteps: LOCK_MAX_STEPS,
      chronosDir: dir(),
    },
    lockSafetyBody,
  );

  it("sweeps 500 seeds with chaos and finds no violator", { timeout: 120_000 }, async () => {
    const out = await runSimTest(
      {
        seeds: 500,
        nodes: 4,
        netFactory: lockNetFactory,
        chaos: lockChaos,
        maxSteps: LOCK_MAX_STEPS,
        chronosDir: dir(),
      },
      lockSafetyBody,
    );
    expect(out.violated).toBe(false);
    expect(out.capsulePath).toBeUndefined();
  });

  it("expires a crashed holder's lease before anyone else gets the lock", async () => {
    const { world, violation } = await directed(quietNet, (sim) => sim.crash("client-a"));
    expect(violation).toBeUndefined();
    expect(world.clients[0]!.acquisitions).toHaveLength(1);
    expect(world.clients[0]!.completedRounds).toBe(0); // never released it
    expectHandOff(world);
  });

  it("expires a partitioned holder's lease before anyone else gets the lock", async () => {
    const { world, violation } = await directed(quietNet, (sim) =>
      sim.partition([["client-a"], ["coordinator", "client-b"]], 300),
    );
    expect(violation).toBeUndefined();
    expectHandOff(world);
  });

  it("refuses a renewal that arrives after the TTL instead of reviving the lease", async () => {
    const { world, violation } = await directed(
      delayRenewals(quietNet, LOCK_TTL * 2),
      () => undefined,
    );
    expect(violation).toBeUndefined();
    expect(world.coordinator.lateRenewalsRejected).toBeGreaterThan(0);
    const grants = world.coordinator.grants;
    expect(grants.length).toBeGreaterThan(1);
    for (let i = 1; i < grants.length; i++) {
      expect(grants[i]!.grantedAt).toBeGreaterThanOrEqual(grants[i - 1]!.expiresAt);
    }
  });

  it("catches the classic bug: timing the lease from when the reply arrives", async () => {
    const out = await runSimTest(
      {
        seeds: 200,
        nodes: 4,
        netFactory: lockNetFactory,
        chaos: lockChaos,
        maxSteps: LOCK_MAX_STEPS,
        chronosDir: dir(),
      },
      makeLockBody({ trustReplyArrival: true }),
    );
    expect(out.violated).toBe(true);
    expect(out.invariant?.name).toBe("lock: at most one client holds an unexpired lease");
    expect(out.capsulePath).toBeDefined();
  });

  it("is deterministic: the same seed yields a bit-identical trace", async () => {
    const opts = {
      seeds: 1,
      nodes: 4,
      netFactory: lockNetFactory,
      chaos: lockChaos,
      maxSteps: LOCK_MAX_STEPS,
    } as const;
    const runOnce = async (seed: bigint) => {
      const sim = buildSimulator(opts, seed);
      await executeScenario(sim, lockSafetyBody);
      return sim.trace.events;
    };
    expect(await runOnce(42n)).toEqual(await runOnce(42n));
  });
});
