import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { MAX_EXPORT_ROWS, mermaidMarkdown } from "./mermaid.js";
import type { MessageFlow } from "./messages.js";
import type { SequenceRow } from "./sequence.js";

export function CopyMermaid({
  rows,
  bySeq,
}: {
  rows: SequenceRow[];
  bySeq: Map<number, MessageFlow>;
}): JSX.Element {
  const { markdown, truncated } = useMemo(() => mermaidMarkdown(rows, bySeq), [rows, bySeq]);
  const [copy, setCopy] = useState<{ text: string; ok: boolean }>();
  const fallback = useRef<HTMLTextAreaElement>(null);
  const current = copy?.text === markdown ? copy : null;

  useEffect(() => {
    if (current && !current.ok) {
      fallback.current?.focus();
      fallback.current?.select();
    }
  }, [current]);

  async function copyDiagram(): Promise<void> {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopy({ text: markdown, ok: true });
    } catch {
      setCopy({ text: markdown, ok: false });
    }
  }

  return (
    <>
      {truncated && <span>Export includes the first {MAX_EXPORT_ROWS} rows.</span>}
      <button type="button" onClick={copyDiagram} aria-live="polite">
        {current?.ok ? "Mermaid copied" : "Copy as Mermaid"}
      </button>
      {current && !current.ok && (
        <div className="copy-fallback">
          <p role="status" id="copy-help">
            Clipboard access failed. Copy the selected Markdown manually.
          </p>
          <textarea
            ref={fallback}
            aria-label="Mermaid Markdown"
            aria-describedby="copy-help"
            readOnly
            value={markdown}
            onFocus={(e) => e.target.select()}
          />
        </div>
      )}
    </>
  );
}
