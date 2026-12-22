---
title: Virtual time and deterministic scheduling in Node.js
description: Understand event ordering, microtask draining, asynchronous callbacks, cancellation, safety checks and step budgets in Chronos.
---

# Virtual time and the scheduler

The virtual clock starts at 0 ms. Scheduling an event for 60 seconds later costs no real minute of waiting. The callback itself still uses CPU time.

## The event heap

Events are ordered by `(time, seq)`. Time is the requested virtual deadline. The increasing sequence number breaks ties in insertion order. Canceled events are skipped without using the step budget.

```ts
import { Simulator } from "@sx4im/chronos";

const sim = new Simulator({ seed: 7n, nodes: 1 });
const env = sim.nodes[0]!.env;
const log: string[] = [];
env.setTimeout(() => { log.push("first"); }, 10);
env.setTimeout(() => { log.push("second"); }, 10);
await sim.run();
// log equals ["first", "second"] and env.now() equals 10
```

## Step loop execution

1. Pick the earliest live event and advance the virtual clock to its deadline.
2. Expire old partitions and apply any configured [chaos](/concepts/network#the-chaos-engine).
3. Run the callback unless a crash just canceled it.
4. Let promise continuations run and surface failures from returned handlers.
5. Evaluate registered safety checks, then continue with the next event.

## The microtask barrier

Chronos uses Node’s native promise queue. A `setImmediate` barrier in the scheduler lets V8 drain queued microtasks. This is a scheduling boundary. Its real duration never becomes simulated time.

Return promises from timer and message handlers. The scheduler tracks them without waiting for an entire handler to complete before dispatching the next step. Otherwise a handler awaiting a future virtual wake could block that very wake. Detached promises and real I/O remain outside this guarantee.

## Virtual sleep

`env.sleep(ms)` resolves when a scheduled wake runs. A crash can cancel that wake. An empty event queue does not imply every promise in application code has resolved. See the [async example](/guide/di#async-and-await).

## Step limits

`await sim.settle()` drains a phase and returns `{ completed, steps }`. It runs chaos and safety checks. A failed safety check throws `InvariantViolated`. Use this operation when the test still needs to schedule another phase.

`await sim.run()` drains the queue and returns `ok`, `violation` or `timeout`. A completed run also checks liveness. A timeout includes the number of steps and pending events. The default budget is 100,000 steps per drain. An intentionally bounded safety test can still be useful, but a timeout cannot establish liveness.

## Event trace logs

The event trace records network activity, faults and violations. It does not serialize every private timer, promise or local variable. Its sequence numbers order recorded events. Use the scenario code to understand which timer or callback caused a send.
