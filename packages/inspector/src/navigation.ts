import { describeEvent } from "./capsule.js";
import type { TraceEvent } from "./types.js";

export type View = "timeline" | "diagram" | "metrics";
export type Shortcut = View | "next" | "previous" | "first" | "failure" | "help";

export const shortcuts = [
  { keys: ["j", "ArrowRight"], action: "next", label: "Next event" },
  { keys: ["k", "ArrowLeft"], action: "previous", label: "Previous event" },
  { keys: ["Home"], action: "first", label: "First matching event" },
  { keys: ["End", "v"], action: "failure", label: "Jump to the violation or last event" },
  { keys: ["1"], action: "timeline", label: "Timeline" },
  { keys: ["2"], action: "diagram", label: "Sequence diagram" },
  { keys: ["3"], action: "metrics", label: "Metrics" },
  { keys: ["?"], action: "help", label: "Show or hide shortcuts" },
] satisfies { keys: string[]; action: Shortcut; label: string }[];

type KeyPress = Pick<
  KeyboardEvent,
  "key" | "altKey" | "ctrlKey" | "metaKey" | "defaultPrevented" | "isComposing"
>;
export function shortcutFor(
  e: KeyPress,
  target: Pick<HTMLElement, "tagName" | "isContentEditable"> | null,
): Shortcut | undefined {
  if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || e.isComposing) return;
  if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? "")) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return shortcuts.find((shortcut) => shortcut.keys.includes(key))?.action;
}

export function filterEvents(raw: TraceEvent[], kind: string, search: string): TraceEvent[] {
  const query = search.trim().toLowerCase();
  if (kind === "all" && !query) return raw;
  return raw.filter((event) => {
    if (kind !== "all" && event.kind !== kind) return false;
    if (!query) return true;
    return (
      event.kind.includes(query) ||
      String(event.seq).includes(query) ||
      String(event.t).includes(query) ||
      describeEvent(event).toLowerCase().includes(query)
    );
  });
}

export function stepIndex(index: number, length: number, direction: "next" | "previous" | "first"): number {
  if (!length) return -1;
  if (direction === "first") return 0;
  return Math.max(0, Math.min(length - 1, index + (direction === "next" ? 1 : -1)));
}

// Bound the number of SVG elements without discarding events. The scrubber
// and keyboard operate over every match, independently of this drawing page.
export const PAGE_SIZE = 400;
export function pageStart(index: number): number {
  return Math.floor(Math.max(0, index) / PAGE_SIZE) * PAGE_SIZE;
}
