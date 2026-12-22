import type { MessageFlow } from "./messages.js";
import type { TraceEvent } from "./types.js";

export interface SequenceRow {
  event: TraceEvent;
  selectSeq: number;
}

// Match the complete trace before filtering. A send-only filter must not
// turn a successful delivery into a drop. Add missing endpoints as context
// rows, and route their clicks to a real match in the current page.
export function sequenceRows(events: TraceEvent[], bySeq: Map<number, MessageFlow>): SequenceRow[] {
  const rows = new Map<number, SequenceRow>();
  for (const event of events) rows.set(event.seq, { event, selectSeq: event.seq });
  for (const event of events) {
    const flow = bySeq.get(event.seq);
    if (!flow) continue;
    for (const endpoint of [flow.send, ...flow.delivers, flow.partitionDrop]) {
      if (!endpoint || rows.has(endpoint.seq)) continue;
      rows.set(endpoint.seq, { event: endpoint, selectSeq: event.seq });
    }
  }
  return [...rows.values()].sort((a, b) => a.event.seq - b.event.seq);
}
