import { describe, expect, it } from "vitest";
import { describeEvent, parseCapsule } from "../src/capsule.js";
import { eventStyle } from "../src/colors.js";
import recording from "../../../docs-site/public/partition-19.json";
import { DEMO_CAPSULE } from "../src/demoCapsule.js";
import { filterEvents } from "../src/navigation.js";
import { indexFlows, networkStats, pairMessages } from "../src/messages.js";
import { sequenceRows } from "../src/sequence.js";
import { MAX_EXPORT_ROWS, mermaidMarkdown } from "../src/mermaid.js";
import type { TraceEvent } from "../src/types.js";

const demo = DEMO_CAPSULE.trace.events;
const flows = pairMessages(demo, true);
const bySeq = indexFlows(flows);

describe("message inspection", () => {
  it("keeps a surviving copy paired when the first was partitioned", () => {
    const { trace } = parseCapsule(JSON.stringify(recording));
    const paired = pairMessages(trace.events, true);
    const index = indexFlows(paired);
    expect(networkStats(paired).total).toEqual({
      sends: 2,
      deliveries: 1,
      drops: 1,
      duplicates: 0,
      unresolved: 0,
    });
    expect(eventStyle(trace.events[2]!).label).toBe("Dropped");
    expect(eventStyle(trace.events[3]!).label).toBe("Dropped");
    expect(eventStyle(trace.events[4]!).label).toBe("Deliver");
    expect(index.get(2)).toBe(index.get(0));
    expect(index.get(4)).toBe(index.get(0));
    const { markdown } = mermaidMarkdown(sequenceRows(trace.events, index), index);
    expect(markdown).toContain("P0--xP1: 0 to 3 ms dropped by partition corrupted 10");
    expect(markdown).toContain("P0->>P1: 0 to 6 ms corrupted 10");
    expect(markdown).toContain("dropped by burst 20");
  });

  it.each([
    { first: 4, second: 2, status: "delivered", losses: 1 },
    { first: 2, second: 2, status: "dropped", losses: 2 },
  ])(
    "retains both copies of a $status send under a send-only filter",
    ({ first, second, status, losses }) => {
      const { trace } = parseCapsule(JSON.stringify(recording));
      const send = trace.events[0]!;
      const paired = pairMessages([
        send,
        { ...trace.events[first]!, seq: 1, t: 1 },
        { ...trace.events[second]!, seq: 2, t: 2 },
      ]);
      expect(paired[0]?.status).toBe(status);
      const index = indexFlows(paired);
      const rows = sequenceRows([send], index);
      expect(rows).toHaveLength(3);
      const { markdown } = mermaidMarkdown(rows, index);
      expect(markdown.match(/--x/g)).toHaveLength(losses);
      expect(markdown).not.toContain("(duplicate)");
      expect(markdown.indexOf("to 1 ms")).toBeLessThan(markdown.indexOf("to 2 ms"));
    },
  );

  it("never labels a partition drop as a delivery when the send is outside the trace window", () => {
    const { trace } = parseCapsule(JSON.stringify(recording));
    const orphan = trace.events[2]!;
    const { markdown } = mermaidMarkdown(sequenceRows([orphan], new Map()), new Map());
    expect(markdown).toContain("P0--xP1");
    expect(markdown).not.toContain("->>");
    expect(describeEvent(orphan)).not.toContain("delivered");
  });

  it("rejects invalid optional corruption flags, keeping older events readable", () => {
    const events = [true, false, "true", null, undefined].map((corrupted, seq) => ({
      ...recording.trace.events[0],
      corrupted,
      seq,
    }));
    const { trace, droppedEvents } = parseCapsule(
      JSON.stringify({ trace: { ...recording.trace, events } }),
    );
    expect(trace.events.map((ev) => ev.seq)).toEqual([0, 4]);
    expect(droppedEvents).toBe(3);
  });

  it("retains deliveries for a send-only filter and sends for a delivery-only filter", () => {
    const sends = sequenceRows(filterEvents(demo, "send", ""), bySeq);
    const incoming = sequenceRows(filterEvents(demo, "deliver", ""), bySeq);
    expect(sends.find(({ event }) => event.seq === 10)?.selectSeq).toBe(0);
    expect(incoming.find(({ event }) => event.seq === 0)?.selectSeq).toBe(10);
    expect(bySeq.get(0)?.status).toBe("duplicated");
    expect(bySeq.get(10)).toBe(bySeq.get(0));
    expect(bySeq.get(12)).toBe(bySeq.get(0));
  });

  it("keeps self-messages and duplicated deliveries in link and overall totals", () => {
    const { links, total } = networkStats(flows);
    expect(total).toEqual({ sends: 9, deliveries: 5, drops: 4, duplicates: 1, unresolved: 0 });
    expect(links.get("node-0")?.get("node-0")).toMatchObject({ sends: 1, deliveries: 1, duplicates: 1 });
  });

  it("does not mix space-delimited channel names or treat unfinished sends as confirmed drops", () => {
    const events: TraceEvent[] = [
      { seq: 0, t: 0, kind: "send", from: "a b", to: "c", summary: "hi" },
      { seq: 1, t: 0, kind: "send", from: "a", to: "b c", summary: "hi" },
      { seq: 2, t: 1, kind: "deliver", from: "a", to: "b c", summary: "hi" },
      { seq: 3, t: 1, kind: "send", from: "a", to: "c", summary: "test" },
      { seq: 4, t: 3, kind: "deliver", from: "a", to: "c", summary: "dropped by partition test" },
    ];
    const grouped = pairMessages(events, true);
    expect(grouped.map((flow) => flow.status)).toEqual(["unresolved", "delivered", "dropped"]);
    expect(networkStats(grouped).total).toMatchObject({ deliveries: 1, drops: 1, unresolved: 1 });
    const indexed = indexFlows(grouped);
    expect(indexed.get(4)).toBe(indexed.get(3));
    const rows = sequenceRows(events, indexed);
    expect(mermaidMarkdown(rows, indexed).markdown).toContain("Note over P0,P1: 0 ms (unresolved)");
  });
});

describe("Mermaid export", () => {
  it("writes fenced GitHub Markdown with stable aliases, drops, duplicates and a violation", () => {
    const result = mermaidMarkdown(sequenceRows(demo, bySeq), bySeq);
    expect(result.truncated).toBe(false);
    expect(result.markdown).toMatch(/^```mermaid\nsequenceDiagram\n/);
    expect(result.markdown).toContain("participant P0 as node-0");
    expect(result.markdown).toContain("P0->>P1: 0 to 10 ms");
    expect(result.markdown).toContain("P1--xP0");
    expect(result.markdown).toContain("P0-->>P0: 0 to 8 ms (duplicate)");
    expect(result.markdown).toContain("VIOLATION");
    expect(result.markdown.endsWith("\n```")).toBe(true);
  });

  it("keeps arbitrary capsule strings inside a single diagram statement", () => {
    const events: TraceEvent[] = [
      {
        kind: "send",
        seq: 0,
        t: 10,
        from: "a\nend; actor x",
        to: "b",
        summary: "payload\r\n```\n%%{init: {}}%%;<b>#60;",
      },
    ];
    const indexed = indexFlows(pairMessages(events));
    const { markdown } = mermaidMarkdown(sequenceRows(events, indexed), indexed);
    expect(markdown.match(/```/g)).toHaveLength(2);
    expect(markdown.split("\n")).toHaveLength(6);
    expect(markdown).not.toContain("%%");
    expect(markdown).not.toContain("<b>");
    expect(markdown).not.toContain("; actor x\n    actor");
    expect(markdown).toContain("#59;");
  });

  it("bounds export size and labels the partial output", () => {
    const rows = Array.from({ length: 50000 }, (_, i) => ({
      event: { seq: i, t: i, kind: "wake" as const, nodeId: "0" },
      selectSeq: i,
    }));
    const { markdown, truncated } = mermaidMarkdown(rows, new Map());
    expect(truncated).toBe(true);
    expect(markdown).toContain(`Showing the first ${MAX_EXPORT_ROWS} rows of 50000`);
    expect(markdown.split("\n").length).toBeLessThan(MAX_EXPORT_ROWS + 10);
  });
});
