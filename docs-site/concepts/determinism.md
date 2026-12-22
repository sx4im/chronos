---
title: Deterministic simulation testing in Node.js
description: Learn what a Chronos seed controls, why the same race can replay, and which Node.js APIs still introduce uncontrolled time, randomness or I/O.
---

# The determinism model

Deterministic simulation testing (DST) runs several logical nodes in a controlled event loop. A seed determines the sequence of random choices. A virtual clock determines when events run. Chronos can repeat a failure when the scenario, inputs, configuration, code and runtime behavior stay the same.

## Finding edge-case failures

Suppose a client retries after 15 ms. An 8 ms outbound request followed by a 9 ms receipt makes the retry leave 2 ms before the receipt arrives. A single ordinary test might never see that ordering. A seed sweep samples many orderings. [Seed 42 in the demo](/guide/quickstart) gives you this particular one.

The PRNG uses xoshiro256** with SplitMix64 seeding. Its top 53 bits supply floating-point samples. Application randomness, delivery timing and chaos all draw from the same generator. Adding an extra random call can change every later choice. Keep the original code and settings when verifying a historical capsule.

## System boundaries

| Dependency | Inside a simulation |
| --- | --- |
| Clock and deadlines | `env.now()` |
| Jitter and sample choices | `env.random()` |
| Request identifiers | `env.uuid()` |
| Timer or sleep | `env.setTimeout(fn, ms)` or `env.sleep(ms)` |
| Requests and replies | `env.net.send` and `env.net.onReceive` |
| Storage or external services | A deterministic in-memory model you provide |

Keep file reads, real network I/O, workers, host locale and environment-dependent decisions outside the simulation. Pass their values in explicitly. Chronos does not virtualize a database, a Node process or a kernel.

## Strict guards

The Vitest adapter and scenario engine temporarily install process-wide guards. The standalone `Simulator` requires explicit injection and installs no guards by itself.

- `CHRONOS_STRICT=route` redirects supported clock, randomness, timeout and immediate globals to the simulation. This is the engine default.
- `CHRONOS_STRICT=throw` rejects global clock and random reads, `setImmediate` and intervals. Timeouts are still routed.
- `CHRONOS_STRICT=off` leaves the globals alone.

In guarded scenarios, `randomUUID()`, synchronous `randomBytes()`, `randomFillSync()` and `getRandomValues()` use the simulation’s seeded stream in route mode. Throw mode rejects them. This covers Node’s named ESM imports and the corresponding Web Crypto methods. The values are predictable. Never use them for secrets.

Both modes reject `randomInt()`, `randomFill()`, callback-style `randomBytes()` and `randomUUIDv7()` where available. Use `env.random()` and `env.uuid()` in simulated code. Replace intervals with a bounded sequence of virtual timeouts.

Captured references, direct Node timer imports, other sources of randomness and I/O can bypass the guards. Use [dependency injection](/guide/di) and run guarded scenarios serially within a process.

## Background and testing

A passing sweep covers the schedules it exercised. It does not prove correctness for every possible execution. Use targeted tests for known edge cases, broader sweeps to look for unexpected ones, and integration tests for the production adapters.

For background, see [FoundationDB’s simulation documentation](https://apple.github.io/foundationdb/testing.html) and [TigerBeetle’s testing guide](https://docs.tigerbeetle.com/concepts/safety/).
