import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseCapsule } from "../src/capsule.js";
import { DEMO_CAPSULE } from "../src/demoCapsule.js";
import { InspectorWorkspace } from "../src/InspectorWorkspace.js";
import { LandingPage } from "../src/LandingPage.js";
import { MetricsDashboard } from "../src/MetricsDashboard.js";
import { SequenceDiagram } from "../src/SequenceDiagram.js";
import { StandaloneNav } from "../src/StandaloneNav.js";
import { pairMessages } from "../src/messages.js";
import { PAGE_SIZE } from "../src/navigation.js";
import recorded from "./fixtures/large-time-77.json";
import partitionCopy from "../../../docs-site/public/partition-19.json";

const capsule = parseCapsule(JSON.stringify(recorded));

describe("Inspector page navigation", () => {
  const props = {
    demo: true,
    onOpen: () => {},
    onDemo: () => {},
    children: "Demo trace",
  };

  it("provides one accessible theme switch in the standalone header", () => {
    const html = renderToStaticMarkup(
      createElement(LandingPage, { ...props, header: createElement(StandaloneNav) }),
    );
    const switches = html.match(/<button [^>]*role="switch"[^>]*>/g) ?? [];
    expect(switches).toHaveLength(1);
    expect(switches[0]).toContain('aria-label="Dark mode"');
    expect(switches[0]).toMatch(/aria-checked="(true|false)"/);
  });

  it("leaves navigation and theme controls to VitePress when embedded", () => {
    const html = renderToStaticMarkup(createElement(LandingPage, props));
    expect(html).not.toMatch(/<(nav|header)\b/);
    expect(html).not.toContain('role="switch"');
    expect(html).toContain("Open capsule");
    expect(html).toContain("Demo trace");
  });
});

describe("Inspector view rendering", () => {
  it("labels delivery attempts separately from successful deliveries", () => {
    const data = parseCapsule(JSON.stringify(partitionCopy));
    const html = renderToStaticMarkup(
      createElement(InspectorWorkspace, { capsule: data, filename: "partition-19.json" }),
    );
    expect(html).toContain("Delivery attempts <span>2</span>");
  });

  it("renders the large-timestamp regression fixture without invalid geometry", () => {
    const html = renderToStaticMarkup(
      createElement(InspectorWorkspace, { capsule, filename: "large.json" }),
    );
    expect(html).toContain("Jump to violation");
    expect(html).toContain("Keyboard shortcuts");
    expect(html).toMatch(/class="event-search"><svg [^>]*aria-hidden="true"/);
    expect(html).toMatch(/<input [^>]*type="search"[^>]*aria-label="Search events"/);
    expect(html).toContain('aria-label="Selected event"');
    expect(html).not.toMatch(/NaN|Infinity/);
    expect(html).toContain("at most one receipt");
  });

  it("limits SVG marker work but keeps all matches reachable by the slider", () => {
    const events = Array.from({ length: PAGE_SIZE * 3 }, (_, i) => ({
      kind: "timer" as const,
      t: i,
      seq: i,
    }));
    const data = { ...capsule, trace: { ...capsule.trace, events, result: "timeout" as const } };
    const html = renderToStaticMarkup(
      createElement(InspectorWorkspace, { capsule: data, filename: "long.json" }),
    );
    expect(html).toContain("Step limit reached");
    expect(html).toContain(`max="${events.length - 1}"`);
    expect(html.match(/class="marker"/g)).toHaveLength(PAGE_SIZE);
    expect(html).not.toContain("Jump to violation");
  });

  it("keeps arrows and the export control when viewing deliveries alone", () => {
    const events = DEMO_CAPSULE.trace.events;
    const html = renderToStaticMarkup(
      createElement(SequenceDiagram, {
        events: events.filter((event) => event.kind === "deliver"),
        nodes: DEMO_CAPSULE.nodes,
        flows: pairMessages(events, true),
        selectedSeq: 10,
        highlight: new Set<number>(),
        onSelect: () => {},
      }),
    );
    expect(html).toContain("Copy as Mermaid");
    expect(html).toContain('class="duplicate"');
    expect(html).toContain('class="active-flow"');
    expect(html).not.toContain('class="lost"');
  });

  it("shows both the blocked attempt and its surviving copy under a delivery-only filter", () => {
    const { trace } = parseCapsule(JSON.stringify(partitionCopy));
    const html = renderToStaticMarkup(
      createElement(SequenceDiagram, {
        events: trace.events.filter((event) => event.seq === 4),
        nodes: trace.nodes,
        flows: pairMessages(trace.events, true),
        selectedSeq: 4,
        highlight: new Set<number>(),
        onSelect: () => {},
      }),
    );
    expect(html).toContain('class="lost"');
    expect(html).toContain("dropped by partition corrupted 10");
    expect(html).toContain("delivered a → b  corrupted 10");
    expect(html).not.toContain('class="duplicate"');
  });

  it("presents incomplete traffic as unresolved and shows self links", () => {
    const flows = pairMessages([{ kind: "send", t: 1, seq: 0, from: "a", to: "a", summary: "ping" }], true);
    const html = renderToStaticMarkup(
      createElement(MetricsDashboard, { capsule, flows, counts: new Map() }),
    );
    expect(html).toContain("0 dropped, 1 unresolved");
    expect(html).toContain("1 sent");
    expect(html).toContain('scope="row"');
  });
});
