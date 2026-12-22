---
title: Simulate latency, loss, duplicate messages and partitions
description: Configure the Chronos network factory and test distributed TypeScript services with reproducible packet loss, duplicates, partitions, crashes and restarts.
---

# Simulated network and chaos

A send schedules work on the virtual clock. There are no real sockets. Both the default network and the fault-injecting network honor partitions and crashed receivers.

## Message delivery scheduling

The default `BasicNetwork` samples a latency between 1 and 50 ms, inclusive. Set equal bounds for a fixed delay. Payloads are cloned to keep nodes from sharing mutable message objects. Use structured-cloneable data.

A message can be blocked by an existing partition or a down destination when sent. Delivery checks the destination and partition again. Links that split in transit can therefore lose a previously scheduled message. A trace describes observable events, not every discarded attempt.

## Fault injection with SimNetwork

Set `netFactory: simNetwork` to enable `dropProb` and `dupProb`. Setting those numbers alone does not enable fault injection on the basic network.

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

## The chaos engine

The simulator considers these choices at each live step during `run()` and `settle()`. All three probabilities default to 0.

| Option | Effect |
| --- | --- |
| `partitionProb` | Split the live nodes into two groups when at least two are available. |
| `crashProb` | Crash a live node if that keeps the number down within the configured bound. |
| `restartProb` | Bring one crashed node back when available. |
| `maxPartitionMs` | Default partition duration, 200 virtual ms. |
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
