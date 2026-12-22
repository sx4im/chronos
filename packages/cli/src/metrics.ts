import type { Trace } from "@sx4im/chronos-core";

// Traces contain summaries, not message IDs. Match identical messages FIFO.
// A cursor keeps repeated sends to the same peer linear in the trace length.
export function traceMetrics(trace: Trace) {
  const counts: Partial<Record<Trace["events"][number]["kind"], number>> = {};
  type Fifo = Map<string, { times: number[]; cursor: number }>;
  const pending: Fifo = new Map();
  const partitioned: Fifo = new Map();
  function enqueue(queues: Fifo, key: string, time: number): void {
    const queue = queues.get(key) ?? { times: [], cursor: 0 };
    queue.times.push(time);
    queues.set(key, queue);
  }
  const prefix = "dropped by partition ";
  let sent = 0;
  let delivered = 0;
  let duplicates = 0;
  let dropped = 0;
  let min = Infinity;
  let max = 0;
  let average = 0;

  for (const ev of trace.events) {
    counts[ev.kind] = (counts[ev.kind] ?? 0) + 1;
    if (ev.kind !== "send" && ev.kind !== "deliver") continue;
    const missed = ev.kind === "deliver" && ev.summary.startsWith(prefix);
    const summary = missed ? ev.summary.slice(prefix.length) : ev.summary;
    const key = JSON.stringify([ev.from, ev.to, summary]);
    if (ev.kind === "send") {
      sent++;
      if (ev.summary.startsWith("dropped ")) {
        dropped++;
        continue;
      }
      enqueue(pending, key, ev.t);
      continue;
    }

    // A partition can block just one of two copies. Prefer fresh sends,
    // then let the surviving copy recover a previously lost send.
    const source = pending.has(key) ? pending : partitioned;
    const queue = source.get(key);
    if (!queue) {
      if (!missed) duplicates++;
      continue;
    }
    const time = queue.times[queue.cursor++]!;
    if (queue.cursor === queue.times.length) source.delete(key);
    if (source === partitioned) {
      if (missed) continue;
      dropped--;
    } else if (missed) {
      enqueue(partitioned, key, time);
      dropped++;
      continue;
    }
    delivered++;
    const latency = ev.t - time;
    min = Math.min(min, latency);
    max = Math.max(max, latency);
    average += (latency - average) / delivered;
  }

  // A stopped run can still have messages in flight. Only a complete
  // run lets us count unpaired sends as lost (e.g. a crash at delivery).
  const unpaired = sent - delivered - dropped;
  if (trace.result === "ok") dropped += unpaired;
  const percent = (n: number) => sent ? (n / sent) * 100 : 0;
  return {
    events: trace.events.length,
    counts,
    network: {
      sent, delivered, duplicates, dropped,
      pending: trace.result === "ok" ? 0 : unpaired,
      deliveryPercent: percent(delivered),
      dropPercent: percent(dropped),
      duplicatePercent: percent(duplicates),
      latencyMs: { min: delivered ? min : 0, max, average },
    },
  };
}
