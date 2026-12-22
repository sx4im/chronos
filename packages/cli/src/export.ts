// Project only the validated fields of each event into the exported timeline.
import type { TraceEvent } from "@sx4im/chronos-core";
import { readCapsule, type FailureCapsule } from "@sx4im/chronos-vitest/engine";
import { resolveCapsulePath, capsuleReadError, CapsulePathRefused, safeBasename } from "./util.js";
import { escapeCsvCell, escapeMarkdownCell, safeText } from "./sanitize.js";
import { writeExport } from "./exportFile.js";
import { C } from "./ui.js";

export interface ExportResult {
  exitCode: number;
  message: string;
}

export interface ExportOptions {
  format?: "csv" | "markdown" | "md" | undefined;
  output?: string | undefined;
}

function nodeId(event: TraceEvent): string {
  switch (event.kind) {
    case "timer":
    case "wake":
    case "crash":
    case "restart":
      return event.nodeId ?? "";
    default:
      return "";
  }
}

function partition(event: Extract<TraceEvent, { kind: "partition" }>): string {
  const groups = event.groups.map((group) => group.join(",")).join("] | [");
  return `Partition [${groups}] healAt=${event.healAt}`;
}

function* csvLines(events: TraceEvent[]): Generator<string> {
  yield "t,seq,kind,nodeId,from,to,summary,name,detail\n";
  for (const event of events) {
    const message = event.kind === "send" || event.kind === "deliver" ? event : undefined;
    const violation = event.kind === "invariant-violation" ? event : undefined;
    const row = [
      String(event.t),
      String(event.seq),
      event.kind,
      nodeId(event),
      message?.from ?? "",
      message?.to ?? "",
      event.kind === "partition" ? partition(event) : (message?.summary ?? ""),
      violation?.name ?? "",
      violation?.detail ?? "",
    ];
    yield row.map(escapeCsvCell).join(",") + "\n";
  }
}

function description(event: TraceEvent): string {
  switch (event.kind) {
    case "send":
    case "deliver": {
      const direction = event.kind === "send" ? "→" : "📥";
      return escapeMarkdownCell(`${event.from} ${direction} ${event.to} : ${event.summary}`);
    }
    case "partition":
      // Escape the group separators as well as the node IDs.
      return escapeMarkdownCell(partition(event));
    case "invariant-violation":
      return `**VIOLATION** ${escapeMarkdownCell(event.name)} - ${escapeMarkdownCell(event.detail)}`;
    default:
      // The kind and node columns already describe these events. Never dump
      // unrelated metadata from a shared capsule into a report.
      return "";
  }
}

function* markdownLines(capsule: FailureCapsule): Generator<string> {
  yield "# Chronos Simulation Trace Export\n\n";
  yield `- **Seed**: ${escapeMarkdownCell(capsule.seed)}\n`;
  yield `- **Nodes**: ${capsule.nodes.map(escapeMarkdownCell).join(", ")}\n`;
  yield `- **Invariant**: ${escapeMarkdownCell(capsule.invariant.name)} (${escapeMarkdownCell(capsule.invariant.detail) || "no detail"})\n`;
  yield `- **Outcome**: ${escapeMarkdownCell(capsule.trace.result)}\n\n`;
  yield "## Event Timeline\n\n";
  yield "| Virtual Time (t) | Log Index (seq) | Event Kind | Node / Lane | Description |\n";
  yield "|---|---|---|---|---|\n";
  for (const event of capsule.trace.events) {
    const lane = escapeMarkdownCell(nodeId(event));
    yield `| ${event.t} | ${event.seq} | ${event.kind} | ${lane} | ${description(event)} |\n`;
  }
}

export async function exportCommand(
  capsulePath: string,
  opts: ExportOptions = {},
): Promise<ExportResult> {
  let capsule: FailureCapsule;
  let source: string;
  try {
    source = resolveCapsulePath(capsulePath);
    capsule = await readCapsule(source);
  } catch (e) {
    return { exitCode: 2, message: capsuleReadError(capsulePath, e) };
  }

  const format = opts.format ?? "markdown";
  if (format !== "csv" && format !== "markdown" && format !== "md") {
    return {
      exitCode: 2,
      message: `\n${C.badgeRose(" ERROR ")} Unknown export format ${safeText(format)} (expected markdown, md, or csv)\n`,
    };
  }
  const events = capsule.trace.events;
  const ext = format === "csv" ? ".csv" : ".md";
  const output = opts.output ?? `${capsulePath.replace(/\.json$/i, "")}.export${ext}`;
  try {
    const target = resolveCapsulePath(output, "write");
    await writeExport(source, target, format === "csv" ? csvLines(events) : markdownLines(capsule));
    return {
      exitCode: 0,
      message: `\n${C.badgeEmerald(" SUCCESS ")} Exported trace to ${C.bold(safeText(output))} (${events.length} events)\n`,
    };
  } catch (e) {
    const reason = e instanceof CapsulePathRefused ? e.message : "destination unavailable";
    return {
      exitCode: 2,
      message: `\n${C.badgeRose(" ERROR ")} Could not write export file ${safeBasename(output)}: ${reason}\n`,
    };
  }
}
