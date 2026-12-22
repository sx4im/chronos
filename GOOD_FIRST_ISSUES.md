# First changes in a fork

The original repository stays public under the [MIT license](LICENSE). While it is archived, make changes in a fork. The [issue history](https://github.com/sx4im/chronos/issues?q=is%3Aissue%20is%3Aclosed) records the behavior that led to each fix.

## Start with one failure

Follow the [setup instructions](CONTRIBUTING.md#local-setup), then run `pnpm test examples/counter`. The test finds a seed that breaks agreement, saves the trace and verifies the same ordered events on replay.

| Try this command | A property to explore |
| --- | --- |
| `pnpm test examples/distributed-lock` | Delay an old holder’s write until the next holder has acquired the lease. Can the resource reject a stale fencing token? |
| `pnpm test examples/rate-limiter` | Retry a request across a refill boundary. How does the limiter prevent a second charge? |
| `pnpm test packages/net` | Force a link to lose a burst of messages. Can a later valid packet still arrive? |

For an end-to-end change, [replay seed 19](docs-site/concepts/network.md#burst-loss-and-corrupted-packets). The receiver accepts corrupted data. Add a check that rejects malformed values, then verify it still accepts a legitimate number. Keep both the failing and corrected scenarios.

## Check the result

Keep one virtual clock and one seeded stream. A disabled fault must preserve the existing random draws and event order. Follow the [development checks](CONTRIBUTING.md#local-setup), then [install the packed release](CONTRIBUTING.md#verify-the-installable-package) in a clean project. Record the exact command and seed with the change.
