---
title: TypeScript API reference
description: Choose the right Chronos entry point, configure a simulation, run Vitest invariants, and read or verify deterministic failure capsules with the Node.js engine.
---

# TypeScript API reference

[Install one package](/guide/quickstart#install) and import the entry points you need. Chronos ships ESM and TypeScript declarations. The CLI and standalone engine work without Vitest.

| Import | Use it for |
| --- | --- |
| `@sx4im/chronos` | `Simulator`, `SimEnv`, `simNetwork`, `SimNetwork` and core primitives |
| `@sx4im/chronos/vitest` | `simTest`, `expectInvariant`, `replayTest` and `assertReplay` |
| `@sx4im/chronos/engine` | Run scenarios, read capsules and verify traces in Node.js |
| `@sx4im/chronos/real` | `RealEnv` and the `RealTransport` interface |
| `@sx4im/chronos/trace` | `TraceLogger`, `Trace` and `TraceEvent` |
| `@sx4im/chronos/core` | The dependency-free simulator primitives |
| `@sx4im/chronos/net` | Fault-injecting network implementation and types |

## Simulator

```ts
import { Simulator, simNetwork } from "@sx4im/chronos";

const sim = new Simulator({
  seed: 42n,
  nodes: ["client", "server"],
  netFactory: simNetwork,
  network: { minLatency: 2, maxLatency: 8, dupProb: 0.1 },
});

let replies = 0;
sim.nodes[0]!.env.net.onReceive(() => { replies++; });
sim.nodes[1]!.env.net.send("client", "ok");
sim.addInvariant({
  name: "at most two deliveries",
  kind: "safety",
  check: () => replies <= 2,
});

const result = await sim.run();
console.log(result.status, result.trace.events);
```

A seed is a `bigint` or a number. Prefer a `bigint` for exact integer inputs. Specify `nodes` as a positive count or an ordered list of unique IDs. The default `BasicNetwork` models latency and connectivity. Pass `netFactory: simNetwork` to enable drops, duplicates, burst loss and corruption. See [network options and chaos](/concepts/network).

| Member | Behavior |
| --- | --- |
| `sim.nodes` | Ordered nodes, each with an `id` and injected `env` |
| `sim.getWorld()` | Current virtual time, node IDs and crashed nodes |
| `sim.addInvariant({ name, kind, check })` | Register a synchronous property. Return false or throw to signal failure. |
| `await sim.settle()` | Drain an intermediate phase with chaos and safety checks. A violation throws `InvariantViolated`. Check the result for a step limit. |
| `await sim.run({ maxSteps })` | Finish execution. Returns `ok`, `violation` or `timeout` as `status` along with the trace. |
| `sim.crash(id)` and `sim.restart(id)` | Change node availability |
| `sim.partition(groups, durationMs)` and `sim.heal()` | Split connectivity or remove the split |
| `sim.configSnapshot()` | Effective network and chaos settings |

Safety checks run after each executed step. Liveness checks run only after the final queue drains. A bounded run can finish with pending work. Treat a timeout as incomplete evidence for liveness.

## SimEnv and RealEnv

Application code receives a `SimEnv`. It supplies `nodeId`, `now()`, `random()`, `uuid()`, `sleep(ms)`, `setTimeout(fn, ms)`, `net.send(to, message)` and `net.onReceive(handler)`. Cancel a scheduled callback with the returned handle’s `cancel()` method. Simulation UUIDs come from the seeded generator.

In production, construct `new RealEnv({ nodeId, transport })` from `@sx4im/chronos/real`. You provide a transport with `send` and `onReceive`. See [dependency injection](/guide/di) and [virtual time](/concepts/scheduler).

## Vitest

### simTest(name, options, body)

Run the scenario once per seed with a fresh simulator. The body receives that simulator. Chronos flushes its remaining events after the body returns. Keep mutable test state inside the body.

| Option | Meaning |
| --- | --- |
| `seeds` | A positive count for seeds 0 through count minus one, or an explicit `bigint[]` |
| `nodes` | A count or list of node IDs |
| `network`, `netFactory`, `chaos` | Optional [fault settings](/concepts/network) |
| `maxSteps` | Optional limit on scheduler steps |
| `chronosDir` | Optional output directory. Defaults to `CHRONOS_DIR` or `.chronos`. |

Use `CHRONOS_SEED` to select one seed, or `CHRONOS_MAX_SEEDS` to cap a sweep. `simTest.only` and `simTest.skip` work like their Vitest counterparts. The default global guards affect the process. Run simulations serially in a given process. See [what Chronos controls](/concepts/determinism).

### expectInvariant(name, predicate)

Inside a scenario, a zero-argument predicate checks the current state immediately. A predicate declaring a world parameter registers a safety check. If there are no pending events it also runs immediately. Both forms must be synchronous. Use `sim.addInvariant` to specify the kind explicitly.

### replayTest(path, body?, netFactory?)

Register a Vitest case. Passing the original body verifies the recorded violation and event sequence. Without a body the test only validates the recording. For an assertion inside an existing test, await `assertReplay` with the same arguments.

## Standalone engine

| Function | Result |
| --- | --- |
| `resolveSeeds(options)` | The effective seed list after overrides |
| `buildSimulator(options, seed)` | A configured simulator for one seed |
| `await executeScenario(sim, body)` | Run a guarded scenario and report a violation or timeout |
| `await runSimTest(options, body)` | Sweep seeds, stopping at the first invariant failure and saving a capsule |
| `await readCapsule(path)` | Read and validate a local failure capsule |
| `parseCapsule(json)` and `validateCapsule(value)` | Validate JSON text or an already parsed value |
| `await replayCapsule(source, body, netFactory?)` | Compare a path or parsed capsule with a fresh run |
| `await shrinkCapsule(path, body, options?)` | Try a bounded reduction and report runs, steps and any output path |

## Failure capsules

A `FailureCapsule` holds `chronosVersion`, a decimal `seed` string, `nodes`, `config`, `maxSteps`, the failed `invariant` and a `trace`. Trace events carry a virtual millisecond `t` and order `seq`. Message events summarize payloads. The recording can contain private data.

[Read a real capsule](/retry-42.json), [verify it with the original code](/guide/replay), or use the [CLI reference](/guide/cli).
