---
title: Chronos CLI reference
description: Run a deterministic Node.js demo, sweep seeds, replay failures, compare traces, export CSV or Markdown, and inspect capsules locally or over MCP.
---

# CLI reference

[Install Chronos](/guide/quickstart#install) in the project first. Use `npx chronos --help` or `pnpm exec chronos --help` to run its local binary. Running `npx chronos` without an installation can resolve an unrelated npm project.

Add `--help` or `-h` to any command to show the reference without running it. For example, `npx chronos sweep --help` leaves the scenario untouched.

## Demo and Inspector

```sh
npx chronos demo
npx chronos demo --open
npx chronos open .chronos/failures/42.json
```

The demo reproduces a duplicate order and verifies its own replay. The Inspector is bundled. Open the printed address and press Ctrl+C to stop the loopback server. Select **Timeline**, **Sequence** or **Metrics**. Press **?** to see keyboard shortcuts or **V** to jump to a violation.

You can <a href="/inspector/" target="_self">try the hosted Inspector</a> with a counter example. A file picked in the browser stays in that browser. The viewer accepts files up to 128 MiB and limits the displayed events in very large traces. Use CLI tools to analyze the full accepted recording.

## Sweep

A scenario is an executable ESM module. Save the <a href="/retry.mjs" download="retry.mjs">example module</a> as `retry.mjs` or write one that exports `nodes` and a function named `body`. It can also export `netFactory`, `network`, `chaos`, `maxSteps` and `chronosDir`. Use `.mjs` for portability across supported Node versions.

```sh
npx chronos sweep retry.mjs --seeds 50
npx chronos sweep retry.mjs 50 --json --fail-on-violation
```

The default count is 1,000. The command reports violating seeds and writes the first failure. Survey mode returns 0 after a successful sweep even if it found violations. For CI, `--fail-on-violation` returns 1 when a seed violates an invariant. Skipped liveness checks also return 1. A configuration, file or execution error returns 2.

## Replay, diff and shrink

```sh
npx chronos replay retry-42.json
npx chronos replay retry-42.json retry.mjs --json
npx chronos diff before.json after.json
npx chronos shrink retry-42.json retry.mjs
```

Replay without a scenario reads metadata. Supply the trusted scenario to execute and compare the run. A mismatch returns 1. Diff compares the ordered event fields and returns 1 on the first difference. An identical result refers to event values, independent of JSON key order, whitespace, or capsule settings. Shrink requires the reproducing scenario to search for a simpler failure. See [replay workflows](/guide/replay#replay-workflows).

## Trace, stats and export

```sh
npx chronos trace retry-42.json
npx chronos stats retry-42.json --json
npx chronos export retry-42.json --format markdown -o trace.md
npx chronos export retry-42.json -f csv -o trace.csv
```

Stats pairs identical message summaries in send order. Two different payloads can share a summary, so latency and duplicate counts are estimates. Messages still in flight when a run stops early appear as pending. A retry is a new send, distinct from a network duplicate.

Without `-o`, export writes beside the input capsule. For `retry-42.json` it creates `retry-42.export.md` by default or `retry-42.export.csv` with `-f csv`. Use `-o` to choose a different path. An existing regular report can be replaced. The CLI rejects links and attempts to overwrite the input capsule.

## Check and doctor

```sh
npx chronos check src
npx chronos doctor
```

Check flags common nondeterministic calls in JS and TS. It uses patterns and can miss aliases or indirect calls. Doctor checks runtime compatibility, guard settings, the bundled Inspector and source diagnostics. Review findings in context, especially for production-only adapters.

## MCP and explain

`chronos mcp` starts a [read-only stdio server](/guide/agents) for the built-in example. Use `--dir` to include a specific folder.

`chronos explain <capsule>` is optional. It may send the seed, nodes, invariant, configuration and summaries of the last 30 events to a model endpoint. Inspect the capsule first. Redaction is best effort. In non-interactive use without a configured provider the command skips the request. No provider is needed for testing, replay or MCP.

## Environment variables

| Setting | Effect |
| --- | --- |
| `CHRONOS_SEED` | Force one signed decimal seed of up to 100 digits. |
| `CHRONOS_MAX_SEEDS` | Limit a numeric sweep to a prefix. Explicit seed arrays keep their order. |
| `CHRONOS_STRICT` | Choose `route` (default), `throw` or `off` for engine guards. |
| `CHRONOS_DIR` | Set the failure directory root. Explicit `chronosDir` wins. |
| `CHRONOS_CAPSULE_DIR` | Allow an extra capsule root for the CLI. |
| `CHRONOS_MAX_CAPSULE_BYTES` | Set the CLI and engine read limit, normally 128 MiB. |
| `CHRONOS_INSPECTOR_DIST` | Point the local server at a trusted Inspector build. |

By default, scenarios must stay under the working directory or `CHRONOS_DIR`. Use `CHRONOS_ALLOW_OUTSIDE_SCENARIOS=1` only when you trust the external program. The separate `CHRONOS_ALLOW_OUTSIDE_CAPSULES=1` relaxes capsule path confinement. Neither option expands MCP’s configured directory.
