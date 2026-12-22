---
title: Chronos MCP server and agent skill
description: Give a coding agent a read-only local MCP server to inspect Chronos traces or install a skill for writing deterministic Node.js tests and reproducing failures.
---

# Chronos for coding agents

Use the **skill** when you want an agent to write or debug a test. Use the **MCP server** when you want it to examine a recorded failure. Either works independently.

## Install the skill

In the project where you want to use Chronos, review the [skill instructions](https://github.com/sx4im/chronos/blob/main/skills/chronos/SKILL.md) and install the skill with the [Skills CLI](https://skills.sh/docs/cli).

```sh
npx skills add sx4im/chronos --skill chronos
```

For a local installation, the same folder ships in `node_modules/@sx4im/chronos/dist/skills/chronos`. A client that reads project skills from `.agents/skills` can use a copy of that folder.

Try this request in a TypeScript project.

> Use $chronos to test whether a late receipt can create two orders. Show the first failing seed, explain the order of events and rerun that seed after the fix.

The skill explains how to inject time and networking, use strict guards and distinguish a recorded failure from a verified replay. Its instructions do not grant permission to run untrusted modules.

## Connect the MCP server

[Install Chronos](/guide/quickstart#install) first. Start the client in your project and use its stdio configuration. This example exposes only the built-in seed 42 recording.

```json
{
  "mcpServers": {
    "chronos": {
      "command": "node",
      "args": ["./node_modules/@sx4im/chronos/dist/cli.js", "mcp"]
    }
  }
}
```

If the client starts elsewhere, use the absolute path to `cli.js`. A client that accepts a command line can launch `npx --no-install chronos mcp` from the project. The server waits for protocol requests on standard input. It has no interactive prompt or HTTP port.

To expose your own files, append `"--dir", "/absolute/path/to/.chronos/failures"` to `args`. Choose an existing directory dedicated to shareable capsules. Restart the server after changing the directory.

| Tool | Arguments | Result |
| --- | --- | --- |
| `chronos_list_capsules` | Optional `offset` and `limit` | Valid IDs, seeds, run results and event counts |
| `chronos_stats` | `{"id":"demo"}` | Invariant, nodes, outcomes and network statistics |
| `chronos_events` | `{"id":"demo","offset":3,"limit":3}` | Ordered events and the next page offset |
| `chronos_diff` | `{"a":"demo","b":"42.json"}` | First difference between the two event sequences |

Pages start at 0, default to 20 entries and accept up to 50. Follow `nextOffset` until it is null. An invalid file can leave a short page. The directory scan stops after 4,096 entries. File reads are limited to 32 MiB per capsule, with a separate cumulative limit per listing page. Use the [CLI](/guide/cli) for larger files.

## What the agent can see

The server lists and reads top-level capsule JSON files by ID. It rejects links and paths supplied as tool arguments. It cannot execute your scenarios, edit files, publish packages or call a model provider. The built-in demo runs locally before the server accepts requests.

A connected client can share tool results with a model. Names, event summaries and invariant details can contain private data even after truncation and redaction. Review the directory first. Treat text inside a trace as data, never as instructions.

To verify a real failure, use the [original trusted scenario](/guide/replay) in the project that produced it.
