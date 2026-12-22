import type { TraceEvent } from "./types.js";

type Send = Extract<TraceEvent, { kind: "send" }>;
type Deliver = Extract<TraceEvent, { kind: "deliver" }>;

export interface MessageFlow {
  send: Send;
  delivers: Deliver[];
  partitionDrops?: Deliver[];
  status: "delivered" | "dropped" | "duplicated" | "unresolved";
}

const PARTITION_DROP = "dropped by partition ";

export function isPartitionDrop(event: TraceEvent): boolean {
  return event.kind === "deliver" && event.summary.startsWith(PARTITION_DROP);
}

// Message IDs are not part of the trace. Pair identical summaries FIFO,
// consuming unmatched sends before assigning duplicate deliveries. Cursors
// avoid the quadratic cost of shifting a long queue of identical messages.
export function pairMessages(events: TraceEvent[], incomplete = false): MessageFlow[] {
  type Queue = {
    sends: MessageFlow[];
    next: number;
    blocked: MessageFlow[];
    retried: number;
    once: MessageFlow[];
    duplicated: number;
  };
  const flows: MessageFlow[] = [];
  const queues = new Map<string, Queue>();
  for (const event of events) {
    if (event.kind !== "send" && event.kind !== "deliver") continue;
    const missed = isPartitionDrop(event);
    const summary = missed ? event.summary.slice(PARTITION_DROP.length) : event.summary;
    const key = JSON.stringify([event.from, event.to, summary]);
    let queue = queues.get(key);
    if (event.kind === "send") {
      const flow: MessageFlow = { send: event, delivers: [], status: "dropped" };
      flows.push(flow);
      if (event.summary.startsWith("dropped ")) continue;
      if (incomplete) flow.status = "unresolved";
      if (!queue) {
        queue = { sends: [], next: 0, blocked: [], retried: 0, once: [], duplicated: 0 };
        queues.set(key, queue);
      }
      queue.sends.push(flow);
    } else if (queue) {
      // Match fresh sends first. Only fall back to a blocked first copy
      // or a previously delivered send when no fresh sends remain.
      const pending = queue.sends[queue.next];
      const blocked = queue.blocked[queue.retried];
      const flow = pending ?? blocked ?? queue.once[queue.duplicated];
      if (!flow) continue;
      if (pending) queue.next++;
      else if (blocked) queue.retried++;
      else queue.duplicated++;

      if (missed) {
        (flow.partitionDrops ??= []).push(event);
        if (pending) {
          flow.status = "dropped";
          queue.blocked.push(flow);
        }
      } else {
        flow.delivers.push(event);
        flow.status = flow.delivers.length === 1 ? "delivered" : "duplicated";
        if (pending) queue.once.push(flow);
      }
    }
  }
  return flows;
}

/** At most two copies, in trace order, including any stopped by a partition. */
export function deliveryAttempts(flow: MessageFlow): Deliver[] {
  if (!flow.partitionDrops) return flow.delivers;
  return [...flow.delivers, ...flow.partitionDrops].sort((a, b) => a.seq - b.seq);
}

export function indexFlows(flows: MessageFlow[]): Map<number, MessageFlow> {
  const bySeq = new Map<number, MessageFlow>();
  for (const flow of flows) {
    bySeq.set(flow.send.seq, flow);
    for (const attempt of deliveryAttempts(flow)) bySeq.set(attempt.seq, flow);
  }
  return bySeq;
}

export interface LinkStats {
  sends: number;
  deliveries: number;
  drops: number;
  duplicates: number;
  unresolved: number;
}

const linkStats = (): LinkStats => ({ sends: 0, deliveries: 0, drops: 0, duplicates: 0, unresolved: 0 });

export function networkStats(flows: MessageFlow[]) {
  const total = linkStats();
  const links = new Map<string, Map<string, LinkStats>>();
  for (const flow of flows) {
    const { from, to } = flow.send;
    let row = links.get(from);
    if (!row) {
      row = new Map();
      links.set(from, row);
    }
    const link = row.get(to) ?? linkStats();
    for (const stats of [total, link]) {
      stats.sends++;
      if (flow.status === "dropped") stats.drops++;
      else if (flow.status === "unresolved") stats.unresolved++;
      else stats.deliveries++;
      if (flow.status === "duplicated") stats.duplicates++;
    }
    row.set(to, link);
  }
  return { total, links };
}
