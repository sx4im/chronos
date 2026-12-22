import { Simulator } from "@sx4im/chronos-core";
import {
  buildCapsule, executeScenario, replayCapsule, type FailureCapsule, type SimTestBody,
} from "@sx4im/chronos-vitest/engine";
import { openSnapshot, type OpenResult } from "./open.js";

// A slow acknowledgement races with a retry. Both messages name the same
// order, but the receiver treats every delivery as a new request.
export const retryOrder: SimTestBody = (sim) => {
  const client = sim.nodes[0]!.env;
  const store = sim.nodes[1]!.env;
  let acknowledged = false;
  let orders = 0;

  client.net.onReceive(() => { acknowledged = true; });
  store.net.onReceive((from) => {
    orders++;
    store.net.send(from, "ack");
  });
  const submit = () => client.net.send("store", "order-7");
  submit();
  client.setTimeout(() => {
    if (!acknowledged) submit();
  }, 15);
  sim.addInvariant({ name: "one order per request", kind: "safety", check: () => orders <= 1 });
};

/** A local example shared by the CLI and the read-only MCP server. */
export async function retryCapsule(): Promise<FailureCapsule> {
  const seed = 42n;
  const sim = new Simulator({
    seed,
    nodes: ["client", "store"],
    network: { minLatency: 8, maxLatency: 12 },
  });
  const { violation } = await executeScenario(sim, retryOrder);
  if (!violation) throw new Error("Demo failed to trigger the retry bug.");
  return buildCapsule(seed, sim, violation);
}

/** Demonstrate replay without importing a scenario, writing files or making requests. */
export async function demoCommand(open = false): Promise<OpenResult> {
  const capsule = await retryCapsule();
  const { seed } = capsule;
  const { reproduced, trace } = await replayCapsule(capsule, retryOrder);
  if (!reproduced) return { exitCode: 1, message: "Demo trace diverged on replay." };

  const lines = [`Chronos demo · seed ${seed} · duplicate order`, ""];
  for (const event of trace.events) {
    const time = `${event.t} ms`.padStart(6);
    if (event.kind === "send" && event.from === "client") {
      lines.push(`${time}  client → store   ${event.t === 0 ? "submit" : "retry"} order-7`);
    } else if (event.kind === "deliver") {
      lines.push(`${time}  ${event.to === "store" ? "store accepted order-7" : "client received the acknowledgement"}`);
    } else if (event.kind === "invariant-violation") {
      lines.push(`${time}  Violation: ${event.name}`);
    }
  }
  lines.push(
    "",
    `Replay matched all ${trace.events.length} events. The client retried before its acknowledgement arrived.`,
    "Fix: store each request ID and ignore repeat submissions.",
  );
  if (!open) {
    lines.push("Inspect the trace locally with `chronos demo --open`.");
    return { exitCode: 0, message: lines.join("\n") };
  }
  const result = await openSnapshot(capsule, "retry demo", { serve: true });
  return { ...result, message: [...lines, "", result.message].join("\n") };
}
