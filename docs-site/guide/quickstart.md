---
title: Quickstart with Node.js, TypeScript and Vitest
description: Install Chronos, reproduce a duplicate request at seed 42, inspect the event sequence, then fix the retry bug and test 1,000 schedules with Vitest.
---

# Reproduce a retry bug in Vitest

A client gives the store 15 ms to confirm an order. If the receipt is late, the client tries again. Can that create two orders?

<a href="/inspector/?capsule=/retry-42.json" target="_self">Open the recorded failure in the Inspector</a> to explore it without installing anything. Choose **Sequence** to see the retry cross the receipt.

## Install

The simulator, fault network, Vitest adapter, CLI, Inspector and MCP server ship in one npm package, [`@sx4im/chronos`](https://www.npmjs.com/package/@sx4im/chronos). Start in an empty directory using a current Node.js LTS release.

```sh
npm init -y
npm install -D @sx4im/chronos vitest@4
npx chronos demo
```

Already using Vitest 2 or later? Keep the project’s compatible Vitest version and omit `vitest@4`. For standalone CLI use, Vitest is optional. The unscoped npm package `chronos` is a separate project.

The demo verifies an intentional failure twice. Look for `Replay matched all 8 events`. Run `npx chronos demo --open` to serve the recording on your machine. Follow the printed loopback URL, then stop the server with Ctrl+C.

## Write the failing test

Save this as `retry.test.ts`. The handler counts every delivery. A safety invariant checks the count after each scheduler step.

```ts
import { simTest } from "@sx4im/chronos/vitest";

simTest("a retry creates one order", {
  seeds: [42n],
  nodes: ["client", "store"],
  network: { minLatency: 8, maxLatency: 12 },
}, (sim) => {
  const client = sim.nodes[0]!.env;
  const store = sim.nodes[1]!.env;
  let received = false;
  let orders = 0;

  client.net.onReceive(() => { received = true; });
  store.net.onReceive((from) => {
    orders++;
    store.net.send(from, "ack");
  });

  const submit = () => client.net.send("store", "order-7");
  submit();
  client.setTimeout(() => {
    if (!received) submit();
  }, 15);

  sim.addInvariant({
    name: "one order per request",
    kind: "safety",
    check: () => orders <= 1,
  });
});
```

## Run the test

```sh
npx vitest run retry.test.ts
```

**The first run should fail.** Chronos saves `.chronos/failures/42.json`. Inspect the virtual times in the trace.

```sh
npx chronos trace .chronos/failures/42.json
npx chronos open .chronos/failures/42.json
```

| Time | What happened |
| ---: | --- |
| 0 ms | The client sends `order-7`. |
| 8 ms | The store accepts the order and replies. |
| 15 ms | The client has no receipt yet and retries. |
| 17 ms | The original receipt reaches the client. |
| 26 ms | The store accepts the retry and breaks the invariant. |

## Fix the handler

Replace the entire `store.net.onReceive` block. Remember the request ID before applying its effect. Acknowledge every delivery so a lost receipt can be recovered.

```ts
const seen = new Set<unknown>();
store.net.onReceive((from, id) => {
  if (!seen.has(id)) {
    seen.add(id);
    orders++;
  }
  store.net.send(from, "ack");
});
```

Run the same test again. Then replace `seeds: [42n]` with `seeds: 1000` and rerun to check seeds 0 through 999. All should pass. This model holds its IDs in memory. A real store that must survive restarts needs to persist the ID together with the order.

## Next steps

- [Inject the environment into a service](/guide/di) so the test runs your code.
- [Add drops and duplicates](/concepts/network) with `netFactory: simNetwork`.
- [Verify a replay](/guide/replay) with the matching scenario module.
- [Inspect capsules from an agent](/guide/agents) without executing application code.

## Upgrading from 0.3

The four split packages are deprecated. They remain installable for historical replays. Keep a copy of the old code and lockfile before migrating.

In the project you want to upgrade, replace the old dependencies together so only one package owns the `chronos` executable.

```sh
npm uninstall @sx4im/chronos-core @sx4im/chronos-net @sx4im/chronos-vitest @sx4im/chronos-cli
npm install -D @sx4im/chronos
```

Keep your compatible Vitest installation if you use the adapter. Change every import in a simulation so the invariant context and error classes come from the same installation.

| Previous import | Unified import |
| --- | --- |
| `@sx4im/chronos-core` | `@sx4im/chronos` or `@sx4im/chronos/core` |
| `@sx4im/chronos-core/real` | `@sx4im/chronos/real` |
| `@sx4im/chronos-core/trace` | `@sx4im/chronos/trace` |
| `@sx4im/chronos-net` | `@sx4im/chronos/net` or `@sx4im/chronos` |
| `@sx4im/chronos-vitest` | `@sx4im/chronos/vitest` |
| `@sx4im/chronos-vitest/engine` | `@sx4im/chronos/engine` |
| `@sx4im/chronos-cli` | `npx chronos` from the installed package |

Run `npx chronos demo` and your test suite. Version 0.4 runs chaos and safety checks during `settle()`, validates malformed settings earlier and requires `uuid()` on custom `SimEnv` implementations. Version 0.5 guards common Node and Web Crypto calls and limits automatic partition duration to seven virtual days. Review changes in delivery order, random draws and configuration before replacing recorded fixtures.
