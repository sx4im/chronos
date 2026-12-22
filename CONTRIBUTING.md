# Contributing to Chronos

Start with [a small task](GOOD_FIRST_ISSUES.md), the [examples](examples) or a reproducible bug. Read our [code of conduct](CODE_OF_CONDUCT.md). Use the [private reporting process](SECURITY.md) for security issues.

If GitHub marks this repository as archived, use a fork for changes, issues and pull requests. To reproduce an older release, check out its tag and use its lockfiles.

## Local setup

Use Node.js 24 LTS for development and the pnpm version pinned in [package.json](package.json). The docs site has a separate npm lockfile.

```sh
git clone https://github.com/sx4im/chronos.git
cd chronos
pnpm install --frozen-lockfile
pnpm exec vitest run packages/core/test/determinism.test.ts
pnpm typecheck && pnpm lint && pnpm build && pnpm test
```

Use `pnpm test:watch` for small changes. For focused tests, pass a path such as `pnpm test examples/counter`. Local runs exercise the full example sweeps. CI caps numeric sweeps at 200 seeds and enforces coverage.

## Determinism comes first

Every simulation gets one virtual clock and one seeded random stream. A repeated run of the same code, configuration, seed and input must produce the same outcome and ordered events.

| In a simulation | Use |
| --- | --- |
| Read a timestamp | `env.now()` |
| Generate a value or identifier | `env.random()` or `env.uuid()` |
| Wait or schedule | `env.sleep(ms)` or `env.setTimeout(fn, ms)` |
| Communicate | `env.net` |

Keep real time, files, sockets, threads and other random sources out of simulated paths. Preserve the single native microtask barrier and the scheduler’s `(time, seq)` ordering. Read [section 2.3 of the architecture guide](docs/architecture.md) before changing async execution. If the determinism guard fails or flakes, fix it first.

Keep core free of runtime dependencies. Maintain strict TypeScript and small, focused files. Add a regression test and a minimal, sanitized capsule fixture for bugs that produce a trace. Use [the test strategy](docs/testing-strategy.md) for background.

## Verify the installable package

```sh
pnpm build
pnpm test:package
```

The smoke test packs `packages/chronos`, installs it with npm in a temporary directory and checks the CLI, both public replays, native Node imports, Inspector assets, MCP handshake and TypeScript declarations. It runs the examples in the README and skill and verifies the quickstart failure and its fix. It needs access to the npm registry.

The workspace keeps the core, network, adapter, CLI and Inspector separate for development. Release the single `@sx4im/chronos` package. The [migration table](https://docs-site-chronos.vercel.app/guide/quickstart#upgrading-from-0-3) maps the old imports.

After building, run `pnpm pack` from `packages/chronos`. pnpm reads the generated `build/` directory and its consumer manifest. To retest a specific archive, pass its path to `pnpm test:package` at the repository root. Publish only the archive that passed that check.

## Work on the site

```sh
npm ci --prefix docs-site
npm --prefix docs-site run typecheck
npm --prefix docs-site run build:site
npm --prefix docs-site run preview
```

Use `npm --prefix docs-site run dev` for live docs edits and `pnpm --filter @sx4im/chronos-inspector dev` for the React Inspector. The combined production build serves the viewer under `/inspector/`. Check the seed 42 retry and seed 19 partition demos, a keyboard-only flow, small screens and both themes.

## Submit a change

1. In an active fork, check open issues and pull requests for related work. Discuss changes to public APIs or trace ordering early.
2. Work on a branch. Add a test for the behavior you want to change.
3. Run the checks above for affected packages. Check the same seed twice for changes to simulation behavior.
4. Use [Conventional Commits](https://www.conventionalcommits.org/). Describe the problem, behavior change, tests and any replay implications in the pull request.

## Report a failure

Include the Chronos and Node.js versions, seed, scenario settings, failed invariant and a small trusted reproduction. Share a capsule only after removing private data. `chronos replay <capsule>` reads a recording. A verified replay also needs the matching scenario and, where applicable, the same network factory. See the [replay guide](https://docs-site-chronos.vercel.app/guide/replay).
