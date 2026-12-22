import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import * as engine from "@sx4im/chronos-vitest/engine";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  readdirSync,
  linkSync,
  renameSync,
  truncateSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { retryCapsule } from "../src/demo.js";
import { startMcp } from "../src/mcp/server.js";
import { testLink } from "./testLink.js";

let base: string;
let dir: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "chronos-mcp-"));
  dir = join(base, "capsules");
  mkdirSync(dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

async function connect(directory?: string, modern = false) {
  const [local, remote] = InMemoryTransport.createLinkedPair();
  const handle = await startMcp(remote, directory);
  const client = new Client(
    { name: "chronos-test", version: "1" },
    {
      versionNegotiation: { mode: modern ? { pin: "2026-07-28" } : "legacy" },
      logger: {},
    },
  );
  onTestFinished(async () => {
    await client.close();
    await handle.close();
  });
  await client.connect(local);
  return client;
}

describe("Chronos MCP over the SDK", () => {
  it.each([false, true])(
    "advertises only four read-only tools and a built-in recording (modern=%s)",
    async (modern) => {
      vi.stubEnv("CHRONOS_DIR", dir);
      writeFileSync(join(dir, "42.json"), JSON.stringify(await retryCapsule()));
      const client = await connect(undefined, modern);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([
        "chronos_diff",
        "chronos_events",
        "chronos_list_capsules",
        "chronos_stats",
      ]);
      for (const tool of tools) {
        expect(tool.annotations).toMatchObject({
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        });
      }
      const list = await client.callTool({
        name: "chronos_list_capsules",
        arguments: {},
      });
      expect(list.structuredContent).toMatchObject({
        capsules: [{ id: "demo", seed: "42", result: "violation" }],
        nextOffset: null,
      });
      const stats = await client.callTool({
        name: "chronos_stats",
        arguments: { id: "demo" },
      });
      expect(stats.structuredContent).toMatchObject({
        seed: "42",
        result: "violation",
        nodes: ["client", "store"],
        invariant: { name: "one order per request" },
        counts: { "invariant-violation": 1 },
      });
      expect(
        (
          await client.callTool({
            name: "chronos_stats",
            arguments: { id: "42.json" },
          })
        ).isError,
      ).toBe(true);
      const diff = await client.callTool({
        name: "chronos_diff",
        arguments: { a: "demo", b: "demo" },
      });
      expect(diff.structuredContent).toMatchObject({
        identical: true,
        firstDifference: null,
      });
    },
  );

  it("lists only top-level recordings, pages through ordered events, and compares a changed trace", async () => {
    const capsule = await retryCapsule();
    const first = capsule.trace.events[0]!;
    if (first.kind !== "send") throw new Error("expected a send");
    first.summary = "password=hunter2\x1b[2J Authorization: Bearer hidden-value";
    Object.assign(first, { extra: "hidden metadata" });
    writeFileSync(join(dir, "-4.shrunk.json"), JSON.stringify(capsule));
    writeFileSync(join(dir, "irrelevant.json"), '{"ordinary":"settings"}');
    writeFileSync(join(dir, ".hidden.json"), JSON.stringify(capsule));
    mkdirSync(join(dir, "child"));
    writeFileSync(join(dir, "child", "secret.json"), JSON.stringify(capsule));
    const before = readdirSync(dir);
    const client = await connect(dir);
    const list = await client.callTool({
      name: "chronos_list_capsules",
      arguments: { limit: 1 },
    });
    expect(list.structuredContent).toMatchObject({
      capsules: [{ id: "demo" }],
      nextOffset: 1,
    });
    const next = await client.callTool({
      name: "chronos_list_capsules",
      arguments: { offset: 1 },
    });
    expect(next.structuredContent).toMatchObject({
      capsules: [{ id: "-4.shrunk.json" }],
      nextOffset: null,
    });
    const page = await client.callTool({
      name: "chronos_events",
      arguments: { id: "-4.shrunk.json", limit: 1 },
    });
    expect(page.structuredContent).toMatchObject({
      offset: 0,
      nextOffset: 1,
      events: [
        {
          kind: "send",
          summary: "password=[REDACTED] Authorization: [REDACTED]",
        },
      ],
    });
    const more = await client.callTool({
      name: "chronos_events",
      arguments: { id: "-4.shrunk.json", offset: 1 },
    });
    expect(more.structuredContent).toMatchObject({
      offset: 1,
      nextOffset: null,
    });
    const diff = await client.callTool({
      name: "chronos_diff",
      arguments: { a: "demo", b: "-4.shrunk.json" },
    });
    expect(diff.structuredContent).toMatchObject({
      identical: false,
      firstDifference: 0,
      right: { summary: "password=[REDACTED] Authorization: [REDACTED]" },
    });
    for (const result of [page, diff]) {
      expect(JSON.stringify(result)).not.toMatch(/hunter2|hidden-value|hidden metadata|u001b/);
    }
    expect(readdirSync(dir)).toEqual(before);
  });

  it("caps candidate work even when the page contains no readable recordings", async () => {
    vi.stubEnv("CHRONOS_MAX_CAPSULE_BYTES", String(256 * 1024 * 1024));
    const large = join(dir, "01-large.json");
    writeFileSync(large, "");
    truncateSync(large, 32 * 1024 * 1024 + 1);
    writeFileSync(join(dir, "02-other.json"), '{"ordinary":true}');
    writeFileSync(join(dir, "03-valid.json"), JSON.stringify(await retryCapsule()));
    const client = await connect(dir);
    const reader = vi.spyOn(engine, "readBoundedFile");
    const list = await client.callTool({
      name: "chronos_list_capsules",
      arguments: { offset: 1, limit: 2 },
    });
    expect(list.structuredContent).toMatchObject({
      capsules: [],
      nextOffset: 3,
    });
    expect(reader).toHaveBeenCalledTimes(1);
    const next = await client.callTool({
      name: "chronos_list_capsules",
      arguments: { offset: 3 },
    });
    expect(next.structuredContent).toMatchObject({
      capsules: [{ id: "03-valid.json" }],
      nextOffset: null,
    });
    const stats = await client.callTool({
      name: "chronos_stats",
      arguments: { id: "01-large.json" },
    });
    expect(stats.isError).toBe(true);
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it("rejects a missing or non-directory root before serving any requests", async () => {
    const file = join(base, "file.json");
    writeFileSync(file, "{}");
    for (const root of ["", file, join(base, "missing")]) {
      const [, remote] = InMemoryTransport.createLinkedPair();
      await expect(startMcp(remote, root)).rejects.toThrow(
        "MCP --dir requires a readable directory.",
      );
    }
  });

  it("refuses paths, invalid pages, unrecognized arguments and malformed JSON without disclosing contents", async () => {
    vi.stubEnv("CHRONOS_ALLOW_OUTSIDE_CAPSULES", "1");
    const outside = join(base, "other.json");
    writeFileSync(outside, JSON.stringify(await retryCapsule()));
    writeFileSync(join(dir, "malformed.json"), "sensitive text");
    const client = await connect(dir);
    for (const args of [
      { id: "../other.json" },
      { id: outside },
      { id: "..\\other.json" },
      { id: "file:///other.json" },
      { id: "malformed.json" },
      { id: "missing.json" },
      { id: "demo", path: outside },
      { id: "demo", offset: -1 },
      { id: "demo", limit: 0 },
      { id: "demo", limit: 51 },
      { id: "demo", offset: 0.5 },
    ]) {
      const result = await client.callTool({
        name: "chronos_events",
        arguments: args,
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain("sensitive text");
      expect(JSON.stringify(result)).not.toContain(basename(base));
    }
  });

  for (const kind of ["hard", "symbolic"]) {
    it("rejects a " + kind + " link to an outside recording", async (context) => {
      const outside = join(base, "other.json");
      writeFileSync(outside, JSON.stringify(await retryCapsule()));
      const id = "alias.json";
      const link = join(dir, id);
      if (kind === "hard") linkSync(outside, link);
      else testLink(context, outside, link);
      const client = await connect(dir);
      const list = await client.callTool({
        name: "chronos_list_capsules",
        arguments: {},
      });
      expect(list.structuredContent).toMatchObject({
        capsules: [{ id: "demo" }],
      });
      const stats = await client.callTool({
        name: "chronos_stats",
        arguments: { id },
      });
      expect(stats.isError).toBe(true);
    });
  }

  it("rejects a directory replaced after startup", async () => {
    const client = await connect(dir);
    renameSync(dir, join(base, "prior"));
    mkdirSync(dir);
    writeFileSync(join(dir, "new.json"), "{}");
    const list = await client.callTool({
      name: "chronos_list_capsules",
      arguments: {},
    });
    expect(list.isError).toBe(true);
  });

  it("rejects a directory linked at startup", async (context) => {
    const alias = join(base, "alias");
    testLink(context, dir, alias, "dir");
    const [, remote] = InMemoryTransport.createLinkedPair();
    await expect(startMcp(remote, alias)).rejects.toThrow(/directory/);
  });
});
