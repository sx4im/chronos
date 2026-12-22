---
title: Replay a failing seed and inspect a Chronos capsule
description: Save a reproducible Node.js test failure, verify the original event sequence, compare two traces and shrink a fault configuration.
---

# Replay and failure capsules

Chronos records enough information to configure a run. You supply the program that ran. Keep the source revision and lockfile alongside important failures.

## Try a known failure

Save the <a href="/retry-42.json" download>seed 42 capsule</a> and the <a href="/retry.mjs" download="retry.mjs">retry scenario</a> in your project as `retry-42.json` and `retry.mjs`. Review the module before running it. These are the inputs to the [homepage example](/).

```sh
npx chronos replay retry-42.json
npx chronos replay retry-42.json retry.mjs --json
npx chronos open retry-42.json
```

The first command reads a summary. The second runs the supplied code and should return `attempted: true` and `reproduced: true`. The last starts the Inspector locally. You can also <a href="/inspector/?capsule=/retry-42.json" target="_self">open this recording in your browser</a>.

## Capsule structure

When a `simTest` invariant fails, the adapter writes `.chronos/failures/<seed>.json`. The file contains the framework version, decimal seed string, ordered node IDs, network and chaos settings, step limit, failed invariant and trace. The trace records selected events and summarized messages. It contains neither application source nor arbitrary snapshots of your process.

Copy a failure to a fixture path before rerunning the same seed. Another failure can overwrite the generated file. Review names, summaries and error text for sensitive data before sharing it.

## Replay workflows

| Goal | How to do it |
| --- | --- |
| Re-run a Vitest case | `CHRONOS_SEED=42 npx vitest run retry.test.ts` |
| Read a recording | `npx chronos trace retry-42.json` |
| Verify the original failure | `npx chronos replay retry-42.json retry.mjs` |
| Find the first different event | `npx chronos diff before.json after.json` |

For a verified replay the seed, node order, effective configuration, invariant name and detail, result, and ordered trace events must match. JSON object key order is immaterial. If the original scenario injected a network, supply the same `netFactory`. Different code or versions can change how the seed is consumed.

After fixing the bug, the old replay may exit 1 with `reproduced: false`. Check `replay.result`. An `ok` result means the new run completed without the recorded violation. A timeout or a different violation needs investigation.

## Regression test in Vitest

To establish that a historical scenario still reproduces a known failure, import the original function from a trusted module.

```js
import { replayTest } from "@sx4im/chronos/vitest";
import { body } from "./retry.mjs";

replayTest("./retry-42.json", body);
```

With a fault network, pass `netFactory` as the third argument. Without a body, `replayTest(path)` only checks the saved violation. For a bug you fixed, keep a passing `simTest` on the failing seed, then cover more seeds.

## Programmatic API

Use the engine entry point outside Vitest.

```js
import { replayCapsule } from "@sx4im/chronos/engine";
import { body } from "./retry.mjs";

const result = await replayCapsule("./retry-42.json", body);
console.log(result.reproduced, result.trace.result);
```

## Shrinking failure capsules

```sh
npx chronos shrink retry-42.json retry.mjs
```

The shrinker first checks baseline reproduction. It tries lower partition, crash and restart probabilities and a smaller step limit. It keeps the seed and targets the same invariant. This is a bounded search, with no guarantee of a global minimum.

A successful reduction writes a sibling `<seed>.shrunk.json`. The default limits are 100 runs, 1,000,000 total steps and a 30-second cooperative deadline. On cancellation the shrinker reports progress and the best result so far without writing a file. If you specify `outDir` in code, choose a trusted directory. The shrinker leaves `.gitignore` alone. The failure recorder can create a `.gitignore` for its own `failures/` subdirectory. Synchronous code that never yields cannot be interrupted by these limits.
