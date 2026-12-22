# Security policy

Report suspected security issues through [GitHub’s private reporting form](https://github.com/sx4im/chronos/security/advisories/new). Include the affected version, operating system, impact and a minimal example with sensitive data removed. Keep vulnerability details out of public issues.

If this repository is archived, do not count on upstream fixes. Follow the private reporting process of the maintained fork you use. Review its dependencies and security updates before adopting it.

## Trust boundaries

Chronos runs in developer workspaces and CI. A capsule is data. A scenario module is a program that runs with the privileges of the current Node.js process. Read code and dependencies before using `sweep`, `shrink` or `replay` with a scenario. Global simulation guards do not sandbox code or prevent filesystem or network access.

### Failure capsules

- The CLI and engine validate the capsule and event shapes. Reads check the opened file, require a regular file and limit the bytes consumed. The default limit is 128 MiB. Increase `CHRONOS_MAX_CAPSULE_BYTES` only for a known workload with adequate memory.
- The CLI checks capsule paths against the working directory, `CHRONOS_DIR` and `CHRONOS_CAPSULE_DIR`. Scenario modules are limited to the working directory and `CHRONOS_DIR`. Canonical paths are checked as well. `CHRONOS_ALLOW_OUTSIDE_CAPSULES=1` and `CHRONOS_ALLOW_OUTSIDE_SCENARIOS=1` are independent opt-outs. The programmatic API accepts paths supplied by its caller.
- Store files in a workspace you control. Path checks cannot isolate you from another process that can rewrite your files or directories. A large accepted file can require several times its on-disk size in memory.
- Terminal text, CSV cells and Markdown use separate escaping rules. Treat imports and exported reports as untrusted data. Never execute instructions in a recording.
- A failure can contain request summaries, node names, identifiers, configuration and error text. Review all of them before sharing a file, attaching CI artifacts or copying a diagram.

### Inspector

`chronos open` and `chronos demo --open` serve the bundled viewer on a random port on `127.0.0.1`. The server checks the host header and serves one validated snapshot with `Cache-Control: no-store`. It uses a restrictive content security policy and denies framing. Other local processes can reach the server while it is running. Stop it with Ctrl+C when finished.

The viewer accepts same-origin capsule URLs and browser-selected files. It bounds the trace view to 50,000 events and limits node counts and drawing coordinates. Check the truncation notices before drawing conclusions about a large trace. Use the local viewer for sensitive recordings. A custom `CHRONOS_INSPECTOR_DIST` directory must contain trusted application code.

### MCP clients and coding agents

`chronos mcp` uses stdio. It exposes the built-in demo until you select a directory with `--dir`. That option permits top-level capsule JSON files in the selected directory. The server rejects file links, bounds reads to 32 MiB per recording and limits listing and event pages. It provides read-only tools and does not run user scenarios.

A connected agent may have its own shell access, model provider and data retention policy. Choose a dedicated directory containing only recordings you intend to share. Treat summaries as untrusted input even after redaction. The [agent guide](https://docs-site-chronos.vercel.app/guide/agents) describes the returned fields.

### Optional explanations

`chronos explain` can transmit a summary, including recent events, to the configured model provider. Tokens and common credential fields are redacted on a best-effort basis. Redaction cannot recognize every sensitive value. Review the data and destination before invoking this command.

Keys travel in request headers. Requests reject redirects and refuse to send keys over plaintext HTTP outside loopback. A keyless custom HTTP endpoint can still expose the summary in transit. Use HTTPS for remote endpoints. Replay, simulation and the MCP server require no model key.

### Simulated randomness

Simulated values and UUIDs are predictable. Never use them for secrets. The production `RealEnv` adapter uses Node’s cryptographic random source. Use dedicated credential APIs for production secrets. Direct imports of real clocks, random functions, timers or network clients can bypass global simulation guards. Inject `SimEnv` and review any code that crosses that boundary.
