# Chronos discovery and release checks

Use the [release history](../CHANGELOG.md), [live documentation](https://docs-site-chronos.vercel.app/) and [GitHub releases](https://github.com/sx4im/chronos/releases) to verify claims. The original [launch drafts and issue proposals](https://github.com/sx4im/chronos/blob/0c8e8068cb416abf3552903449ab4a7102da2b4d/docs/GITHUB_SEO_AND_LAUNCH_PLAYBOOK.md) document an earlier project stage. Some commands, package names and issue suggestions there have changed.

## Help someone find the right project

- Describe the concrete task in GitHub About. Keep TypeScript, Node.js, deterministic simulation testing and Vitest visible. Check that the website link points to the canonical documentation.
- Choose topics that match shipped behavior, including fault injection, replay, network simulation, the agent skill and MCP server. Avoid tagging unrelated products or technologies.
- Keep one installation path at the top of the README. Run the instructions in a fresh project. Check the link to a real failure and show the expected sequence.
- Preserve old documentation links. Each guide needs an accurate page title, summary, canonical address and a useful next action. Check clean URLs with a direct request and a browser reload.

## Before a release

1. Run the [development and package checks](../CONTRIBUTING.md), including strict consumer types and the seed 42 quickstart. Confirm that only `packages/chronos` is publishable.
2. Build the docs and Inspector together. Verify the sitemap, crawler rules, preview image, keyboard controls, contrast and narrow-screen layout.
3. Compare the package version, CLI, failure capsule, Inspector, changelog and citation metadata. Keep the exact tested tarball and its checksum.
4. Confirm CI for the commit you intend to tag. Publish only to the authorized channels. Verify the named package on the registry before recommending a registry command.
5. In a clean directory, download the public release, verify the checksum and install it. Run `chronos demo` and open the same recording in the hosted Inspector. Verify the agent instructions and MCP tools from the installed artifact.

## Measure separately

Record the UTC date, exact query, sort order, number of results and the project’s position in GitHub repository search. Repeat the same searches after indexing. A topic list sorted by stars and a best-match keyword search answer different questions.

Useful baseline queries include `"deterministic simulation testing" language:TypeScript`, `deterministic simulation testing nodejs`, `deterministic simulation testing typescript` and `topic:deterministic-simulation-testing` sorted by stars.

Review documentation traffic, referral sources and package downloads over comparable periods. Keep private analytics out of public release notes. A single lab run or search result cannot establish adoption, availability in a search index or a sustained ranking change.

## Share a reproducible result

For an approved announcement, lead with the bug, the seed, a small code example and the tested fix. Link directly to the recording and the release. Avoid claims of exhaustive correctness or exclusive language support. Respect each community’s contribution rules.
