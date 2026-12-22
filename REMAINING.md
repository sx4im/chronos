# Known limits and follow-up work

The [issue tracker](https://github.com/sx4im/chronos/issues) records proposals and past reports. Check the linked code and release notes when evaluating older issues.

## Correctness boundaries

- Dependency injection is the replay contract. Guards are process-wide. Captured function references, unguarded native APIs, external I/O and processes can bypass them. [Strict mode](docs-site/concepts/determinism.md#strict-guards) covers common Node and Web Crypto reads. The static checker catches common direct calls but cannot analyze all aliases and dependencies. Run guarded simulations serially per process.
- Return promises from handlers so the scheduler can observe rejections. Detached tasks and synchronous code that never yields remain the application’s responsibility.
- The trace records selected events and message summaries. Recorded data cannot reconstruct arbitrary application state. Identical summaries can make delivery statistics ambiguous. A send still pending at failure time is not proof of loss.
- Simulated restarts preserve application objects unless the scenario explicitly changes them. A bounded safety sweep cannot establish eventual convergence.
- The shrinker has cooperative run, step and time budgets. A smaller reproducer can still have more than one possible reduction.

## Candidates for future work

1. Test additional guard and static-analysis coverage without affecting unrelated code in the same process. Preserve a single source of simulated time and randomness.
2. Extend the [example tests](GOOD_FIRST_ISSUES.md) with a distinct workload or recovery property. New faults must leave existing seeds unchanged when disabled.
3. Profile representative workloads before changing the generator or scheduler. Preserve pure TypeScript, the zero-dependency core and replay compatibility.

See the [release history](CHANGELOG.md), [development checks](CONTRIBUTING.md) and [security boundaries](SECURITY.md).
