import { describeEvent } from "./capsule.js";
import { deliveryAttempts, isPartitionDrop, type MessageFlow } from "./messages.js";
import type { SequenceRow } from "./sequence.js";

// GitHub embeds this in Markdown and then parses Mermaid. Keep all syntax,
// participant IDs and line breaks under our control, including in labels.
function label(input: string): string {
  const text = Array.from(input.slice(0, 240)).slice(0, 120).join("");
  return (
    text
      .replace(/[\s\x00-\x1f\x7f-\x9f]/gu, " ")
      .replace(/[`#%;<>&]/gu, (char) => `#${char.charCodeAt(0)};`)
      .trim() + (input.length > text.length ? "…" : "")
  );
}

export const MAX_EXPORT_ROWS = 80;
export function mermaidMarkdown(rows: SequenceRow[], bySeq: Map<number, MessageFlow>) {
  const actors = new Map<string, string>();
  const declarations: string[] = [];
  const lines: string[] = [];
  const actor = (id: string) => {
    const existing = actors.get(id);
    if (existing) return existing;
    const pid = `P${actors.size}`;
    actors.set(id, pid);
    declarations.push(`participant ${pid} as ${label(id) || pid}`);
    return pid;
  };

  for (const { event } of rows.slice(0, MAX_EXPORT_ROWS)) {
    const flow = bySeq.get(event.seq);
    if (event.kind === "deliver" && flow) continue; // represented by the send
    if (event.kind === "send" || event.kind === "deliver") {
      const from = actor(event.from);
      const to = actor(event.to);
      const summary = label(event.summary);
      const attempts = flow ? deliveryAttempts(flow) : [];
      if (flow?.status === "unresolved") {
        const target = from === to ? from : `${from},${to}`;
        lines.push(`Note over ${target}: ${event.t} ms (unresolved) ${summary}`);
      } else if (attempts.length) {
        for (const [i, attempt] of attempts.entries()) {
          const duplicate = i > 0 && flow?.status === "duplicated";
          const arrow = isPartitionDrop(attempt) ? "--x" : duplicate ? "-->>" : "->>";
          lines.push(
            `${from}${arrow}${to}: ${event.t} to ${attempt.t} ms ${duplicate ? "(duplicate) " : ""}${label(attempt.summary)}`,
          );
        }
      } else {
        const delivered = event.kind === "deliver" && !isPartitionDrop(event);
        lines.push(
          `${from}${delivered ? "->>" : "--x"}${to}: ${event.t} ms ${delivered ? "" : "(no delivery) "}${summary}`,
        );
      }
    } else {
      const node = "nodeId" in event ? event.nodeId : undefined;
      const target = node !== undefined ? actor(node) : (actors.values().next().value ?? actor("Chronos"));
      lines.push(`Note over ${target}: ${event.t} ms ${label(describeEvent(event))}`);
    }
  }
  const truncated = rows.length > MAX_EXPORT_ROWS;
  if (truncated) lines.push(`Note over P0: Showing the first ${MAX_EXPORT_ROWS} rows of ${rows.length}`);
  const body = [...declarations, ...lines].map((line) => `    ${line}`).join("\n");
  return { markdown: `\`\`\`mermaid\nsequenceDiagram\n${body}\n\`\`\``, truncated };
}
