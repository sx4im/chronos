import { describe, expect, it } from "vitest";
import { filterEvents, PAGE_SIZE, pageStart, shortcutFor, stepIndex } from "../src/navigation.js";
import { MAX_RENDERED_EVENTS, parseCapsule } from "../src/capsule.js";
import { DEMO_CAPSULE } from "../src/demoCapsule.js";
import { timeAxis } from "../src/chart.js";
import recorded from "./fixtures/large-time-77.json";

const key = (key: string) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  defaultPrevented: false,
  isComposing: false,
});

describe("Inspector keyboard navigation", () => {
  it("maps navigation, view and help keys", () => {
    for (const [input, command] of Object.entries({
      j: "next",
      ArrowRight: "next",
      k: "previous",
      ArrowLeft: "previous",
      "1": "timeline",
      "2": "diagram",
      "3": "metrics",
      Home: "first",
      End: "failure",
      v: "failure",
      V: "failure",
      "?": "help",
    })) {
      expect(shortcutFor(key(input), null)).toBe(command);
    }
  });

  it("leaves form fields, editable content and system shortcuts alone", () => {
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
      expect(shortcutFor(key("j"), { tagName, isContentEditable: false })).toBeUndefined();
    }
    expect(shortcutFor(key("1"), { tagName: "DIV", isContentEditable: true })).toBeUndefined();
    for (const flag of ["metaKey", "ctrlKey", "altKey", "defaultPrevented", "isComposing"]) {
      expect(shortcutFor({ ...key("v"), [flag]: true }, null)).toBeUndefined();
    }
  });

  it("clamps at both boundaries and steps across gaps left by filtering", () => {
    const events = filterEvents(DEMO_CAPSULE.trace.events, "deliver", " NODE-0 ");
    expect(events.map((e) => e.seq)).toEqual([10, 11, 12, 13, 14]);
    const byNode = filterEvents(events, "all", "node-1");
    expect(byNode.map((e) => e.seq)).toEqual([14]);
    expect(stepIndex(0, 0, "next")).toBe(-1);
    expect(stepIndex(0, 5, "previous")).toBe(0);
    expect(stepIndex(4, 5, "next")).toBe(4);
    expect(stepIndex(4, 5, "first")).toBe(0);
    expect(stepIndex(3, 5, "next")).toBe(4);
    expect(pageStart(-1)).toBe(0);
    expect(pageStart(PAGE_SIZE - 1)).toBe(0);
    expect(pageStart(PAGE_SIZE)).toBe(PAGE_SIZE);
  });

  it("preserves the failure and its causal window when truncating a long trace", () => {
    const events = Array.from({ length: MAX_RENDERED_EVENTS + 4 }, (_, seq) => ({
      seq,
      kind: "timer",
      t: seq,
    }));
    const violation = { ...recorded.trace.events.at(-1), seq: events.length };
    const parsed = parseCapsule(
      JSON.stringify({
        ...recorded,
        trace: { ...recorded.trace, events: [...events, violation] },
      }),
    );
    expect(parsed.truncatedEvents).toBe(5);
    expect(parsed.trace.events[0]?.seq).toBe(5);
    expect(parsed.trace.events.at(-1)).toEqual(violation);
  });
});

describe("bounded virtual time axis", () => {
  it("does not iterate by timestamp when adding one cannot advance time", () => {
    const t = recorded.trace.events[0]!.t;
    expect(t + 1).toBe(t);
    const { ticks, position } = timeAxis(t, t, 400);
    expect(ticks).toEqual([t]);
    expect(position(t)).toBe(200);
  });

  it("does not collapse late timestamps or overflow for opposite-sign finite extrema", () => {
    for (const [min, max] of [
      [0, 100_000_000],
      [-Number.MAX_VALUE, Number.MAX_VALUE],
    ] as const) {
      const { ticks, position } = timeAxis(min, max, 10000);
      expect(ticks.length).toBeLessThanOrEqual(21);
      expect(ticks.every(Number.isFinite)).toBe(true);
      expect(position(min)).toBe(0);
      expect(position(max)).toBe(10000);
      expect(position((min + max) / 2)).toBe(5000);
    }
  });
});
