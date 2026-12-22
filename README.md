# <img src="assets/logo.svg" width="32" height="32" alt="" /> Chronos

**Deterministic simulation testing for TypeScript and Node.js.** Reproduce a race condition in Vitest, step through the messages that caused it, then check the fix across hundreds of schedules.

[Quickstart](https://docs-site-chronos.vercel.app/guide/quickstart) · [Open a real failure](https://docs-site-chronos.vercel.app/inspector/?capsule=/retry-42.json) · [API](https://docs-site-chronos.vercel.app/api/) · [MCP and agent skill](https://docs-site-chronos.vercel.app/guide/agents) · [Releases](https://github.com/sx4im/chronos/releases)

[![CI](https://github.com/sx4im/chronos/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sx4im/chronos/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-225899)](LICENSE)

## Try it

Use a current Node.js LTS release. Chronos ships **one npm package**, [`@sx4im/chronos`](https://www.npmjs.com/package/@sx4im/chronos), with the simulator, fault network, CLI, trace Inspector, Vitest adapter and local MCP server.

```sh
npm install -D @sx4im/chronos vitest@4
npx chronos demo
```

The command runs an intentionally broken order handler and verifies the same failure twice. At seed 42 the client retries after 15 ms. Its original receipt arrives at 17 ms. The store counts the order a second time at 26 ms.

```text
Replay matched all 8 events. The client retried before its acknowledgement arrived.
```

[![Chronos sequence diagram showing the retry crossing the original receipt](docs-site/public/social.png)](https://docs-site-chronos.vercel.app/inspector/?capsule=/retry-42.json)

Run `npx chronos demo --open` for a local Inspector. Or [write the failing test and fix the handler](https://docs-site-chronos.vercel.app/guide/quickstart) in your editor.

If you already have a compatible Vitest version, omit `vitest@4`. Vitest is optional for standalone simulations and the CLI. Install the scoped package before using `npx chronos`. The unscoped npm package `chronos` belongs to another project.

## Test your code

In `orders.test.ts`, model a network that sometimes delivers a message twice. Count the order only once per request ID. Each seed gets a fresh store.

```ts
import { simNetwork } from "@sx4im/chronos";
import { simTest } from "@sx4im/chronos/vitest";

simTest("one order per request", {
  seeds: 100,
  nodes: ["client", "store"],
  netFactory: simNetwork,
  network: { dupProb: 0.25 },
}, (sim) => {
  const [client, store] = sim.nodes;
  const seen = new Set<unknown>();
  let orders = 0;

  store!.env.net.onReceive((_from, requestId) => {
    if (seen.has(requestId)) return;
    seen.add(requestId);
    orders++;
  });
  client!.env.net.send("store", "order-7");
  sim.addInvariant({
    name: "one order after delivery",
    kind: "liveness",
    check: () => orders === 1,
  });
});
```

Run `npx vitest run orders.test.ts`. Remove the `seen.has` check to see a failure. Chronos saves the first failing seed, settings, invariant and event trace in `.chronos/failures/<seed>.json`. Restore the check, run the failing seed again, then rerun the sweep.

## How replay works

Chronos runs your nodes on one thread with a virtual clock and one seeded random stream. The scheduler orders simultaneous events by insertion order. Inject [`SimEnv`](https://docs-site-chronos.vercel.app/guide/di) into the code that uses time, randomness or networking. The same service can take `RealEnv` and a transport in production.

- **Time** advances to the next event. Schedule work with `env.setTimeout` or `env.sleep`. Check `completed` after `await sim.settle()`.
- **Network** delays, partitions and crashed nodes are built in. Add `netFactory: simNetwork` for independent drops, duplicates, burst loss or corruption. [See a corrupted copy arrive after a partition](https://docs-site-chronos.vercel.app/inspector/?capsule=/partition-19.json).
- **Safety** checks run after each step. **Liveness** checks run when the final queue drains. A timeout cannot establish eventual success.
- **Replay** requires the original program, network factory, configuration and compatible dependencies. A seed cannot reproduce real database calls, OS threads or unmodeled I/O. Use `CHRONOS_STRICT=throw` to catch common accidental uses of globals.

The core simulator has zero runtime dependencies. The CLI loads the MCP SDK only when starting the server. See [determinism and its limits](https://docs-site-chronos.vercel.app/concepts/determinism) and the [determinism tests](packages/core/test/determinism.test.ts).

## Inspect and replay

Download the [capsule](docs-site/public/retry-42.json) and [matching scenario](docs-site/public/retry.mjs) to your working directory. Review the scenario before running it. A scenario is executable code.

```sh
npx chronos stats retry-42.json --json
npx chronos trace retry-42.json
npx chronos replay retry-42.json retry.mjs --json
npx chronos open retry-42.json
```

Without a scenario, `replay` reads the recording. With one, it checks whether the run and its ordered events match. Use `diff` to locate the first differing event or `shrink` to try a smaller fault configuration. In CI, `sweep retry.mjs 100 --fail-on-violation` exits 1 if it finds a violation. [CLI reference](https://docs-site-chronos.vercel.app/guide/cli)

## For coding agents

Install the [Chronos skill](skills/chronos/SKILL.md) to help an agent write a simulation, reproduce a seed or test a fix.

```sh
npx skills add sx4im/chronos --skill chronos
```

The [read-only MCP server](https://docs-site-chronos.vercel.app/guide/agents) gives a client four tools to list recordings, summarize a failure, page through events and compare traces. Start it with `npx chronos mcp` for the built-in demo. Add `--dir .chronos/failures` to expose that directory’s eligible JSON files. Review trace contents first. A connected client may share results with a model.

## Examples

| Example | Property under test |
| --- | --- |
| [Replicated counter](examples/counter) | Which drops or duplicates cause replicas to disagree? |
| [Raft-lite](examples/raft-lite) | Can two nodes lead the same term or disagree on a committed entry? |
| [CRDT register](examples/crdt) | Do replicas converge on the last write after recovery? |
| [Gossip](examples/gossip) | Can a stale delivery roll back a record? |
| [Two-phase commit](examples/twophase-commit) | Can participants reach conflicting decisions? |
| [Distributed lock](examples/distributed-lock) | Can a delayed renewal leave two clients holding the same lease? |
| [Rate limiter](examples/rate-limiter) | Can duplicate requests or a fast client clock exceed the token budget? |

## Upgrading from 0.3

The four split packages are deprecated and remain available for old replays. Keep the original code and lockfile for those recordings. Follow the [migration guide](https://docs-site-chronos.vercel.app/guide/quickstart#upgrading-from-0-3) to replace the packages and update imports. The [changelog](CHANGELOG.md) explains changes that can affect traces.

## Project

For a reproducible setup, pin `@sx4im/chronos@0.5.0` and keep your lockfile. [Release 0.5.0](https://github.com/sx4im/chronos/releases/tag/v0.5.0) includes the package archive, checksums and both sample failures. The MIT license lets you maintain a fork. While this repository is archived, file issues and pull requests with the fork you use. The [guides](docs-site/guide), [API reference](docs-site/api/index.md) and bundled Inspector also work locally.

[Documentation](https://docs-site-chronos.vercel.app/) · [Original walkthrough](https://www.youtube.com/watch?v=7d9_jUrygKM) · [Build and test a fork](CONTRIBUTING.md) · [First changes in a fork](GOOD_FIRST_ISSUES.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Contributors](https://github.com/sx4im/chronos/graphs/contributors)

[MIT](LICENSE) © Saim Shafique
