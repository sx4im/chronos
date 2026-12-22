// chronos stats — display detailed trace metrics from a capsule.

import { readCapsule, type FailureCapsule } from "@sx4im/chronos-vitest/engine";
import { resolveCapsulePath, capsuleReadError } from "./util.js";
import { traceMetrics } from "./metrics.js";
import { safeText } from "./sanitize.js";
import { C, drawBox, renderTopBanner } from "./ui.js";
import { CHRONOS_VERSION } from "@sx4im/chronos-core";

export interface StatsResult {
  exitCode: number;
  message: string;
}

export async function statsCommand(capsulePath: string, json = false): Promise<StatsResult> {
  let capsule: FailureCapsule;
  try {
    capsule = await readCapsule(resolveCapsulePath(capsulePath));
  } catch (e) {
    return {
      exitCode: 2,
      message: capsuleReadError(capsulePath, e),
    };
  }

  const { seed, nodes, maxSteps, invariant, trace } = capsule;
  const data = { seed, nodes, maxSteps, invariant, result: trace.result, ...traceMetrics(trace) };
  if (json) return { exitCode: 0, message: JSON.stringify(data, null, 2) };
  const { counts, network } = data;
  const { sent, delivered, dropped, duplicates, pending, latencyMs } = network;
  const status = trace.result;
  const lines: string[] = [
    `${C.bold("Simulation Metadata")}:`,
    `  ${C.cyan("•")} Seed:            ${C.white(safeText(seed))}`,
    `  ${C.cyan("•")} Nodes:           ${C.white(String(nodes.length))} [${nodes.map((n) => safeText(n)).join(", ")}]`,
    `  ${C.cyan("•")} Steps Budget:    ${C.white(String(maxSteps))}`,
    `  ${C.cyan("•")} Result Outcome:  ${
      status === "violation"
        ? C.rose("✕ Invariant Violation")
        : status === "timeout"
          ? C.amber("⧗ Timeout (step budget exhausted — run truncated)")
          : C.emerald("✔ OK")
    }`,
    "",
    `${C.bold("Event Breakdown")}:`,
    `  ${C.cyan("•")} Total Events:     ${C.white(String(data.events))}`,
    `  ${C.cyan("•")} Network Sends:    ${C.white(String(counts.send ?? 0))}`,
    `  ${C.cyan("•")} Network Delivers: ${C.white(String(counts.deliver ?? 0))}`,
    `  ${C.cyan("•")} Node Crashes:     ${C.white(String(counts.crash ?? 0))}`,
    `  ${C.cyan("•")} Node Restarts:    ${C.white(String(counts.restart ?? 0))}`,
    `  ${C.cyan("•")} Net Partitions:   ${C.white(String(counts.partition ?? 0))}`,
    `  ${C.cyan("•")} Invariant Viol:   ${C.white(String(counts["invariant-violation"] ?? 0))}`,
    "",
    `${C.bold("Virtual Network Metrics")}:`,
    `  ${C.cyan("•")} Messages Sent:    ${C.white(String(sent))}`,
    `  ${C.cyan("•")} Msg Deliver Rate: ${C.emerald(`${network.deliveryPercent.toFixed(1)}%`)} (${delivered} delivered)`,
    `  ${C.cyan("•")} Msg Drop Rate:    ${dropped > 0 ? C.rose(`${network.dropPercent.toFixed(1)}%`) : C.slate("0.0%")} (${dropped} dropped)`,
    `  ${C.cyan("•")} Msg Dup Rate:     ${duplicates > 0 ? C.amber(`${network.duplicatePercent.toFixed(1)}%`) : C.slate("0.0%")} (${duplicates} duplicated)`,
    `  ${C.cyan("•")} Unresolved Sends: ${C.white(String(pending))}`,
    `  ${C.cyan("•")} Latency Bounds:   ${C.white(`${latencyMs.min}–${latencyMs.max} ms`)} (avg: ${latencyMs.average.toFixed(1)} ms)`,
  ];

  if (status === "violation") {
    lines.push(
      "",
      `${C.bold("Violation Context")}:`,
      `  ${C.rose("✕")} Invariant:       ${C.bold(safeText(invariant.name))}`,
      `  ${C.rose("•")} Detail:          ${C.white(safeText(invariant.detail) || "(no detail)")}`,
    );
  }

  const title = `${C.indigo("CHRONOS TRACE STATS")} ${C.muted(`v${CHRONOS_VERSION}`)}`;

  return {
    exitCode: 0,
    message: renderTopBanner() + drawBox(title, lines),
  };
}
