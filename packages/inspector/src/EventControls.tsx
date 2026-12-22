import type { JSX } from "react";
import { ArrowRightIcon } from "./Icons.js";
import { describeEvent } from "./capsule.js";
import { KIND_STYLE } from "./colors.js";
import { PAGE_SIZE, pageStart } from "./navigation.js";
import type { TraceEvent } from "./types.js";

interface EventControlsProps {
  selected: TraceEvent;
  index: number;
  length: number;
  onStep: (direction: "next" | "previous") => void;
  onScrub: (index: number) => void;
}

export function EventControls({
  selected,
  index,
  length,
  onStep,
  onScrub,
}: EventControlsProps): JSX.Element {
  const { color, label } = KIND_STYLE[selected.kind];
  const start = pageStart(index);
  return (
    <div className="event-controls">
      <div className="scrubber">
        <button
          type="button"
          aria-label="Previous event"
          title="Previous event (K)"
          disabled={index === 0}
          onClick={() => onStep("previous")}
        >
          <ArrowRightIcon className="previous-icon" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Next event"
          title="Next event (J)"
          disabled={index === length - 1}
          onClick={() => onStep("next")}
        >
          <ArrowRightIcon aria-hidden="true" />
        </button>
        <span>
          {index + 1} / {length}
        </span>
        <input
          type="range"
          aria-label="Selected event"
          min="0"
          max={length - 1}
          value={index}
          disabled={length === 1}
          aria-valuetext={`Event ${index + 1} of ${length}, ${label} at ${selected.t} ms`}
          onChange={(e) => onScrub(e.target.valueAsNumber)}
        />
        {length > PAGE_SIZE && (
          <span>
            Chart {start + 1} to {Math.min(start + PAGE_SIZE, length)}
          </span>
        )}
      </div>
      <div className="event-detail" role="status" aria-atomic="true">
        <strong style={{ color }}>{label}</strong>
        <code>seq {selected.seq}</code>
        <code>{selected.t} ms</code>
        <span>{selected.kind === "invariant-violation" ? selected.name : describeEvent(selected)}</span>
      </div>
    </div>
  );
}
