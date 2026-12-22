import { describe, expect, it } from "vitest";
import { validateCapsule } from "@sx4im/chronos-vitest/engine";
import recording from "../../inspector/test/fixtures/partition-copy-19.json";
import { retryCapsule } from "../src/demo.js";
import { capsuleStats, diffCapsules, eventPage } from "../src/mcp/views.js";

describe("MCP capsule previews", () => {
  it("reports a successful second copy once and preserves true corruption flags", () => {
    const capsule = validateCapsule(structuredClone(recording));
    expect(capsuleStats("demo", capsule).network).toMatchObject({
      sent: 2,
      delivered: 1,
      dropped: 1,
      duplicates: 0,
      pending: 0,
      latencyMs: { min: 6, max: 6, average: 6 },
    });
    const page = eventPage("demo", capsule, 0, 6);
    expect(page.events[0]).toMatchObject({ corrupted: true });
    expect(page.events[4]).toMatchObject({ corrupted: true });
    expect(page.events[3]).not.toHaveProperty("corrupted");

    const right = structuredClone(capsule);
    Object.assign(right.trace.events[0]!, { corrupted: "invalid" });
    const diff = diffCapsules("a", capsule, "b", right);
    expect(diff.left).toHaveProperty("corrupted", true);
    expect(diff.right).not.toHaveProperty("corrupted");
  });

  it("counts two blocked copies as one loss and matches fresh sends first", () => {
    const capsule = validateCapsule(structuredClone(recording));
    const events = capsule.trace.events;
    capsule.trace.events = [
      events[0]!,
      events[2]!,
      { ...events[2]!, seq: 3, t: 3 },
    ];
    expect(capsuleStats("demo", capsule).network).toMatchObject({
      sent: 1,
      dropped: 1,
      delivered: 0,
      duplicates: 0,
    });
    capsule.trace.events[2] = { ...events[0]!, seq: 3, t: 3 };
    capsule.trace.events.push(events[4]!);
    expect(capsuleStats("demo", capsule).network).toMatchObject({
      sent: 2,
      dropped: 1,
      delivered: 1,
      duplicates: 0,
      latencyMs: { average: 3 },
    });
  });

  it("limits UTF-8 bytes and resumes exactly where each page stopped", async () => {
    const capsule = await retryCapsule();
    capsule.trace.events = Array.from({ length: 60 }, (_, seq) => ({
      kind: "send",
      seq,
      t: seq,
      from: "a",
      to: "b",
      summary: "界".repeat(512),
    }));
    const seen: number[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = eventPage("demo", capsule, offset, 50);
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(
        16 * 1024,
      );
      expect(page.events.length).toBeLessThan(50);
      expect(page.events.length).toBeGreaterThan(0);
      seen.push(...page.events.map((event) => event!.seq));
      offset = page.nextOffset;
    }
    expect(seen).toEqual(capsule.trace.events.map((event) => event.seq));
    expect(eventPage("demo", capsule, 60, 1)).toMatchObject({
      events: [],
      nextOffset: null,
    });
  });

  it("limits node and partition previews and omits extra nested fields", async () => {
    const capsule = await retryCapsule();
    capsule.nodes = Array.from({ length: 50 }, (_, i) => "node-" + i);
    capsule.trace.events = [
      {
        kind: "partition",
        seq: 1,
        t: 1,
        healAt: 30,
        groups: Array.from({ length: 5 }, () => capsule.nodes.slice(0, 5)),
      },
    ];
    Object.assign(capsule.invariant, { metadata: "private data" });
    const stats = capsuleStats("demo", capsule);
    expect(stats).toMatchObject({ nodeCount: 50, nodesTruncated: true });
    expect(stats.nodes).toHaveLength(24);
    expect(JSON.stringify(stats)).not.toContain("private data");
    expect(eventPage("demo", capsule, 0, 20).events).toEqual([
      {
        kind: "partition",
        seq: 1,
        t: 1,
        healAt: 30,
        groupCount: 5,
        groupsTruncated: true,
        groups: Array.from({ length: 4 }, () => capsule.nodes.slice(0, 4)),
      },
    ]);
  });

  it("compares full events even if the preview omits the differing fields", async () => {
    const left = await retryCapsule();
    const right = structuredClone(left);
    Object.assign(right.trace.events[0]!, {
      extra: { message: "private data" },
    });
    const diff = diffCapsules("a", left, "b", right);
    expect(diff).toMatchObject({ identical: false, firstDifference: 0 });
    expect(diff.left).toEqual(diff.right);
    expect(JSON.stringify(diff)).not.toContain("private data");
    right.trace.events = [];
    expect(diffCapsules("a", left, "b", right)).toMatchObject({
      firstDifference: 0,
      right: null,
    });
  });
});
