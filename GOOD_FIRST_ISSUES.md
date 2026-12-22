# First contributions

Look at [open starter issues](https://github.com/sx4im/chronos/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) and [active pull requests](https://github.com/sx4im/chronos/pulls) before starting. Check the latest release as some issues describe older behavior.

## Start with a test

Follow the [setup instructions](CONTRIBUTING.md#local-setup), then run `pnpm test examples/counter`. Watch a seeded fault break agreement and see how the test verifies the same ordered events on replay.

## Example ideas

| Proposal | A useful first test |
| --- | --- |
| [Distributed lock with lease expiration](https://github.com/sx4im/chronos/issues/20) | Delay an old holder’s write until the next holder has acquired the lease. Check that the resource rejects the stale fencing token. |
| [Distributed token bucket](https://github.com/sx4im/chronos/issues/26) | Use a burst at the refill boundary and assert the allowed count in virtual time. Represent a fixed clock offset in the model, keeping one scheduler clock. |

Use a small deterministic scenario, a clearly stated invariant and an example of what would break it. Prefer the existing [example layout](examples). Show the exact command to run the test.

## Network proposals

[Packet corruption](https://github.com/sx4im/chronos/issues/23) and [burst loss](https://github.com/sx4im/chronos/issues/19) require agreement on payload types, trace semantics and configuration compatibility. Discuss the API before implementation. When a new fault is disabled it must leave both random draws and the ordered trace unchanged.

## Check existing features first

Version 0.4 includes the [trace diff and JSON reports](docs-site/guide/cli.md), [keyboard navigation and Mermaid copy](packages/inspector/src), and [seeded identifiers](docs-site/guide/di.md). Good follow-ups include a small regression for a real fault, a tested application recipe, or a reproducible accessibility issue with keyboard steps.

See [how to submit a change](CONTRIBUTING.md#submit-a-change).
