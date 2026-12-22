---
title: Distributed systems testing examples
description: Run seven TypeScript examples for Raft, leases, token buckets, counters, CRDTs, gossip and two-phase commit under deterministic network faults.
---

# Distributed systems examples

Start with the [duplicate order](/guide/quickstart) for a single test you can copy. The seven [repository examples](https://github.com/sx4im/chronos/tree/main/examples) exercise larger protocols. Each model specifies the property it checks and the faults it allows.

## Run an example

From a checkout of the repository, use a current Node.js LTS release and the pnpm version in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm test examples/counter
```

Replace `counter` with any directory below. Full sweeps can take a while. To sample a smaller range on a POSIX shell, run `CHRONOS_MAX_SEEDS=50 pnpm test examples/raft-lite`. The register, gossip and transaction suites each run 1,000 seeds by default. A passing sweep covers the schedules tested.

## Replicated counter

The [counter](https://github.com/sx4im/chronos/tree/main/examples/counter) increments on every received message. Duplicating a message can increment twice. Losing a message can leave a replica behind.

The test checks agreement on a reliable network, then searches for a failing seed with drops and duplicates enabled. It saves the failure and verifies the trace using the same network factory. Start here to learn [failure replay](/guide/replay).

## Raft elections and replication

[Raft-lite](https://github.com/sx4im/chronos/tree/main/examples/raft-lite) uses virtual election timeouts and heartbeats. A 2,000-seed sweep checks two safety properties during a bounded run with drops, duplicates, partitions, crashes and restarts.

- At most one node can become leader in a given term.
- Committed entries must agree across live nodes.

The protocol is simplified. The bounded test makes no promise about how quickly an election will succeed.

## Last-writer-wins register

The [CRDT example](https://github.com/sx4im/chronos/tree/main/examples/crdt) records writes that actually ran. After faults stop, replicas exchange state over a reliable simulated network. They must agree on the highest timestamp, breaking ties by writer ID.

[Seed 55](https://github.com/sx4im/chronos/blob/main/examples/crdt/fixtures/chaos-55.json) caught a problem in the recovery test itself. A new partition interrupted the exchange that was supposed to restore consistency. The regression test checks that recovery now completes.

## Gossip replication

In the [gossip test](https://github.com/sx4im/chronos/tree/main/examples/gossip), each peer writes two versions of a key and shares its records with randomly chosen neighbors. Versions must never decrease, even when messages arrive late. After eight rounds at most, a reliable exchange checks that all peers hold the latest writes.

## Two-phase commit

The [transaction test](https://github.com/sx4im/chronos/tree/main/examples/twophase-commit) covers both votes, coordinator timeouts and retries. A commit requires unanimous approval and a coordinator commit decision. Committed and aborted participants must never coexist. A lost decision can leave a participant undecided.

## Distributed lock with expiring leases

The [lease test](https://github.com/sx4im/chronos/tree/main/examples/distributed-lock) checks that two clients never hold the lock at once. A delayed renewal must arrive before the lease expires. The test sweeps 500 seeds with network faults, then demonstrates why timing a lease from the reply can give two clients overlapping access.

## Rate limiting under clock skew

The [token bucket](https://github.com/sx4im/chronos/tree/main/examples/rate-limiter) uses the limiter’s clock for refill and charges each request once. A 500-seed sweep covers crashes, partitions and retries. A second scenario trusts the client clock and shows how a fast clock can grant extra requests.

## Build your own workload

To start a new test, [inject the environment](/guide/di), define a safety or liveness property, then [choose the network faults](/concepts/network).
