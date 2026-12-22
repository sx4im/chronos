// Visual encoding for each trace event kind (§3.8). One source of truth shared by
// the Timeline and SequenceDiagram so the two views stay visually consistent.

import type { TraceEvent } from "@sx4im/chronos-core";
import { isPartitionDrop } from "./messages.js";

export type EventKind = TraceEvent["kind"];

export interface KindStyle {
  /** Human label, e.g. "Send". */
  label: string;
  /** Theme color used for ticks, markers, and legend. */
  color: string;
  /** Short glyph rendered on a marker. */
  short: string;
  /** One-line description of when this event fires. */
  hint: string;
}

export const KIND_STYLE: Record<EventKind, KindStyle> = {
  timer: { label: "Timer", color: "var(--muted)", short: "T", hint: "A timer was scheduled (env.setTimeout)." },
  wake: { label: "Wake", color: "var(--wake)", short: "W", hint: "A scheduled timer fired and woke its node." },
  send: {
    label: "Send",
    color: "var(--blue)",
    short: "⇉",
    hint: "A node sent a message over the simulated net.",
  },
  deliver: {
    label: "Deliver",
    color: "var(--green)",
    short: "→",
    hint: "A delivery succeeded or a partition blocked it.",
  },
  crash: {
    label: "Crash",
    color: "var(--crash)",
    short: "✕",
    hint: "A node crashed and its inbox went offline.",
  },
  restart: { label: "Restart", color: "var(--restart)", short: "↻", hint: "A crashed node was restarted." },
  partition: {
    label: "Partition",
    color: "var(--amber)",
    short: "▤",
    hint: "A network partition began/ended between node groups.",
  },
  "invariant-violation": {
    label: "Violation",
    color: "var(--red)",
    short: "!",
    hint: "A safety or liveness invariant failed.",
  },
};

// A drop can be recorded on send or when a partition blocks delivery.
export function eventStyle(event: TraceEvent) {
  const lost = (event.kind === "send" && event.summary.startsWith("dropped ")) || isPartitionDrop(event);
  return lost ? { label: "Dropped", color: "var(--red)" } : KIND_STYLE[event.kind];
}

/** Ordered kinds for the legend. */
export const KIND_ORDER: EventKind[] = [
  "wake",
  "send",
  "deliver",
  "timer",
  "crash",
  "restart",
  "partition",
  "invariant-violation",
];
