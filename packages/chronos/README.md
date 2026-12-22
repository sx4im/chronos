# @sx4im/chronos

Deterministic simulation testing for TypeScript and Node.js. Run a distributed system on a virtual clock, introduce network faults, then reproduce a race from its seed and scenario.

[Quickstart](https://docs-site-chronos.vercel.app/guide/quickstart) · [Inspector](https://docs-site-chronos.vercel.app/inspector/?capsule=/retry-42.json) · [API](https://docs-site-chronos.vercel.app/api/) · [GitHub](https://github.com/sx4im/chronos)

## Get started

Use Node.js 20 or later with ESM. Choose a supported Node.js LTS release for new projects. Install just `@sx4im/chronos` for the CLI, simulator, Inspector or MCP server. The Vitest adapter uses your project's Vitest installation.

```sh
npm install -D @sx4im/chronos vitest@4
npx chronos demo
npx chronos demo --open
```

The demo reproduces a duplicate order at seed 42 and verifies all eight recorded events. Follow the local address to inspect the failure. Stop the server with Ctrl+C.

## Test a service

```ts
import { simTest } from "@sx4im/chronos/vitest";

simTest("a message arrives", { seeds: 100, nodes: 2 }, (sim) => {
  let received = false;
  sim.nodes[1]!.env.net.onReceive(() => { received = true; });
  sim.nodes[0]!.env.net.send(sim.nodes[1]!.id, "hello");
  sim.addInvariant({
    name: "delivery",
    kind: "liveness",
    check: () => received,
  });
});
```

Save as `delivery.test.ts` and run `npx vitest run delivery.test.ts`. Use a compatible Vitest 2 or later for the adapter. The rest of Chronos works without Vitest.

## Entry points

- `@sx4im/chronos` includes `Simulator`, `SimEnv` and `simNetwork`. Pass `netFactory: simNetwork` to enable independent drops, duplication, [burst loss and packet corruption](https://docs-site-chronos.vercel.app/concepts/network#burst-loss-and-corrupted-packets).
- `@sx4im/chronos/vitest` provides `simTest`, `expectInvariant` and `replayTest`.
- `@sx4im/chronos/engine` runs scenarios and verifies recordings in Node.js.
- `@sx4im/chronos/real` adapts a production transport to the same interface.
- `@sx4im/chronos/core`, `/net` and `/trace` expose the individual primitives.

An exact replay needs the original code, dependencies, configuration and input order. Keep real I/O outside simulations. Review trace contents before sharing, and only execute trusted scenarios.

[CLI commands](https://docs-site-chronos.vercel.app/guide/cli) · [Read-only MCP and agent skill](https://docs-site-chronos.vercel.app/guide/agents) · [Migration from split packages](https://docs-site-chronos.vercel.app/guide/quickstart#upgrading-from-0-3) · [MIT license](https://github.com/sx4im/chronos/blob/main/LICENSE)
