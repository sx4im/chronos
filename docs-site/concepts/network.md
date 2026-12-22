---
title: Simulate burst loss, packet corruption and partitions
description: Use a seeded network to test TypeScript services under packet corruption, burst loss, duplication and partitions. Replay a delivery that survives a network split.
---

# Simulated network and chaos

A send schedules work on the virtual clock. There are no real sockets. Both the default network and the fault-injecting network honor partitions and crashed receivers.

## Message delivery scheduling

The default `BasicNetwork` samples a latency between 1 and 50 ms, inclusive. Set equal bounds for a fixed delay. Payloads are cloned to keep nodes from sharing mutable message objects. Use structured-cloneable data.

A message can be blocked by an existing partition or a down destination when sent. Delivery checks the destination and partition again. Links that split in transit can therefore lose a previously scheduled message. A trace describes observable events, not every discarded attempt.

## Fault injection with SimNetwork

Set `netFactory: simNetwork` to enable drops, duplicates, burst loss and corruption. The basic network ignores these four options.

```ts
import { Simulator, simNetwork } from "@sx4im/chronos";

const sim = new Simulator({
  seed: 5n,
  nodes: ["a", "b"],
  netFactory: simNetwork,
  network: { minLatency: 1, maxLatency: 10, dupProb: 1 },
});

const received: unknown[] = [];
sim.nodes[1]!.env.net.onReceive((_from, payload) => {
  received.push(payload);
});
sim.nodes[0]!.env.net.send("b", "ping");
const result = await sim.run();
// result.status is "ok" and received contains two copies of "ping"
```

A drop decision happens first. A surviving message can get an independently scheduled duplicate. Varying delays can reorder deliveries. The same configuration works with `simTest` and a CLI scenario that exports `netFactory`.

## Burst loss and corrupted packets

<a href="/inspector/?capsule=/partition-19.json" target="_self">Open seed 19 in the Inspector</a>. At 3 ms a partition blocks one copy of a message. A burst drops the next send at 5 ms. After the link recovers, the first message’s duplicate reaches the receiver at 6 ms. The receiver accepts a malformed value and breaks its numbers-only rule.

Save the <a href="/partition.mjs" download="partition.mjs">scenario</a> and <a href="/partition-19.json" download>recording</a> in a directory with `@sx4im/chronos@0.5.0` installed. Review the scenario before running it.

```sh
npx chronos replay partition-19.json partition.mjs --json
npx chronos stats partition-19.json
```

Use these fields in `network`. All probabilities must be between 0 and 1.

| Field | Behavior |
| --- | --- |
| `dropProb` | Independent loss probability on a healthy link. Defaults to 0. |
| `burstDrop` | Optional `{ p, r, lossProbBad }`. Each direction starts healthy. Before each eligible send, a healthy link goes bad with probability `p` and a bad link recovers with probability `r`. A bad link uses `lossProbBad` instead of `dropProb`. The default bad-link loss is 1. |
| `corruptProb` | Wraps a surviving message as `{ corrupted: true, payload }`. Defaults to 0. Affected sends and deliveries carry `corrupted: true` in the trace. |
| `dupProb` | Schedules a second, independently cloned delivery. Both copies share the corruption decision. Defaults to 0. |

A blocked link or crashed destination at send time skips these draws. Omitting `burstDrop` and leaving `corruptProb` at zero preserves the previous random sequence. To reproduce a failure, supply the same network factory on replay.

## The chaos engine

The simulator considers these choices at each live step during `run()` and `settle()`. All three probabilities default to 0.

| Option | Effect |
| --- | --- |
| `partitionProb` | Split the live nodes into two groups when at least two are available. |
| `crashProb` | Crash a live node if that keeps the number down within the configured bound. |
| `restartProb` | Bring one crashed node back when available. |
| `maxPartitionMs` | Default duration of 200 virtual ms. The engine and capsule reader accept at most 604,800,000 ms (seven virtual days). |
| `maxCrashFraction` | Fraction of nodes allowed down through automatic crashes, 0.5 by default. |

## Targeted faults

```ts
sim.partition([["a"], ["b"]], 50);
sim.crash("b");
sim.restart("b");
sim.heal();
```

A crash cancels pending work owned by the node. Restart changes availability. Your scenario must model any loss of volatile state, reconstruction from storage, or re-registration of background work. Healing a partition does not automatically resend lost messages.

## Deterministic execution

For convergence, distinguish the period with faults from recovery. Use a finite workload, let the fault phase run, then model recovery explicitly. The [CRDT and gossip examples](/examples) show how to test the final state without assuming that a dropped update will eventually arrive on its own.
