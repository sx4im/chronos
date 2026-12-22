# Chronos development status

Chronos 0.4 combines the Node.js simulator, fault network, Vitest adapter, CLI, Inspector and agent tools in [one distribution](packages/chronos). The source layers remain separate. See the [changelog](CHANGELOG.md) for release history and [CI](https://github.com/sx4im/chronos/actions/workflows/ci.yml) for current verification.

| Area | What works | Where to look |
| --- | --- | --- |
| Simulation | Virtual time, one seeded generator, crash-aware scheduling, safety and liveness checks | [Core](packages/core/src), [determinism guard](packages/core/test/determinism.test.ts) |
| Networking | Latency, delivery loss, duplicates, partitions and crashes | [Network](packages/net/src), [fault guide](docs-site/concepts/network.md) |
| Vitest and engine | Seed sweeps, bounded capsule reads, replay comparison and bounded failure shrinking | [Engine](packages/vitest/src/engine.ts) |
| CLI | Replayable demo, first-event diff, CI reports, trace export, checks and loopback Inspector | [CLI reference](docs-site/guide/cli.md) |
| Inspector | Keyboard timeline, sequence diagrams, Mermaid copy, metrics and browser-local imports | [Inspector](packages/inspector) |
| Agent tools | Read-only local MCP server and reusable test-writing instructions | [Agent guide](docs-site/guide/agents.md), [skill](skills/chronos) |
| Examples | Counter, Raft-lite, CRDT, gossip and two-phase commit | [Examples](docs-site/examples.md) |

## Reproduce the checks

Follow [Contributing](CONTRIBUTING.md) for workspace tests, the package consumer test and the docs build. The [seed 42 recording](docs-site/public/retry-42.json) is checked against the CLI demo, the [scenario](docs-site/public/retry.mjs) and the [Vitest quickstart](docs-site/guide/quickstart.md).

See [known limits and future work](REMAINING.md) and the [security policy](SECURITY.md).
