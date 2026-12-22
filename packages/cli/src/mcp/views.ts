import type { TraceEvent } from "@sx4im/chronos-core";
import type { FailureCapsule } from "@sx4im/chronos-vitest/engine";
import { compareEvents } from "../diff.js";
import { sanitizeSummary } from "../explain.js";
import { traceMetrics } from "../metrics.js";
import { safeText } from "../sanitize.js";

// All free text is untrusted. Keep the same redaction as chronos explain
// and return only the fields defined by each event kind.
const preview = (text: string, limit = 256) =>
  safeText(sanitizeSummary(text), limit);
const node = (id: string) => preview(id, 64);

export function capsuleStats(id: string, capsule: FailureCapsule) {
  const { seed, nodes, maxSteps, invariant, trace } = capsule;
  return {
    id,
    seed,
    nodes: nodes.slice(0, 24).map(node),
    nodeCount: nodes.length,
    nodesTruncated: nodes.length > 24,
    maxSteps,
    result: trace.result,
    invariant:
      trace.result === "violation"
        ? { name: preview(invariant.name), detail: preview(invariant.detail) }
        : null,
    ...traceMetrics(trace),
  };
}

function eventPreview(event?: TraceEvent) {
  if (!event) return null;
  const { t, seq, kind } = event;
  const base = { t, seq, kind };
  switch (event.kind) {
    case "timer":
    case "wake":
    case "crash":
    case "restart":
      return event.nodeId === undefined
        ? base
        : { ...base, nodeId: node(event.nodeId) };
    case "send":
    case "deliver":
      return {
        ...base,
        from: node(event.from),
        to: node(event.to),
        summary: preview(event.summary),
        ...("corrupted" in event && event.corrupted === true
          ? { corrupted: true }
          : {}),
      };
    case "invariant-violation":
      return {
        ...base,
        name: preview(event.name),
        detail: preview(event.detail),
      };
    case "partition":
      return {
        ...base,
        healAt: event.healAt,
        groups: event.groups
          .slice(0, 4)
          .map((group) => group.slice(0, 4).map(node)),
        groupCount: event.groups.length,
        groupsTruncated:
          event.groups.length > 4 ||
          event.groups.some((group) => group.length > 4),
      };
  }
}

export function eventPage(
  id: string,
  capsule: FailureCapsule,
  offset: number,
  limit: number,
) {
  const source = capsule.trace.events;
  const events = [];
  let remaining = 16 * 1024 - 512; // room for ID and pagination metadata
  for (let i = offset; i < source.length && events.length < limit; i++) {
    const event = eventPreview(source[i]);
    const size = Buffer.byteLength(JSON.stringify(event)) + 1;
    if (size > remaining) break;
    remaining -= size;
    events.push(event);
  }
  const next = offset + events.length;
  return {
    id,
    offset,
    total: source.length,
    events,
    nextOffset: next < source.length ? next : null,
  };
}

export function diffCapsules(
  a: string,
  left: FailureCapsule,
  b: string,
  right: FailureCapsule,
) {
  // Compare full events, not redacted previews. The CLI's human-readable
  // message can contain arbitrary additional fields and stays local.
  const { firstDifference } = compareEvents(
    left.trace.events,
    right.trace.events,
  );
  return {
    a,
    b,
    identical: firstDifference === undefined,
    firstDifference: firstDifference ?? null,
    left:
      firstDifference === undefined
        ? null
        : eventPreview(left.trace.events[firstDifference]),
    right:
      firstDifference === undefined
        ? null
        : eventPreview(right.trace.events[firstDifference]),
  };
}
