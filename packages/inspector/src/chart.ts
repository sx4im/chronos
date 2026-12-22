import { useEffect, useRef, useState } from "react";
import type { TraceEvent } from "./types.js";

export interface ChartProps {
  events: TraceEvent[];
  selectedSeq: number | null;
  highlight: Set<number>;
  onSelect: (seq: number) => void;
}

// Map the entire virtual domain into a bounded pixel range. Opposite-sign
// finite endpoints can overflow on subtraction, so normalize those separately.
export function timeAxis(min: number, max: number, pixels: number) {
  const span = max - min;
  const position = (t: number) => {
    if (min === max) return pixels / 2;
    if (t <= min) return 0;
    if (t >= max) return pixels;
    const fraction = Number.isFinite(span) ? (t - min) / span : (t / 2 - min / 2) / (max / 2 - min / 2);
    return fraction * pixels;
  };
  // Adding a small step to a large finite timestamp can return the timestamp
  // itself forever. Iterate over a bounded number of pixel divisions instead.
  const ticks = new Set<number>([min]);
  const divisions = Math.min(20, Math.max(1, Math.floor(pixels / 95)));
  for (let i = 1; i < divisions && min !== max; i++) {
    const f = i / divisions;
    const t = Number.isFinite(span) ? min + span * f : min * (1 - f) + max * f;
    const rounded =
      span >= divisions && Number.isSafeInteger(min) && Number.isSafeInteger(max) ? Math.round(t) : t;
    ticks.add(rounded);
  }
  ticks.add(max);
  return { position, ticks: [...ticks] };
}

export function timeLabel(t: number): string {
  return t.toString().length > 9 ? Number(t.toPrecision(4)).toString() : t.toString();
}

export function useChart(selectedSeq: number | null) {
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = viewport.current;
    const mark = container?.querySelector("[data-selected=true]");
    if (!container || !mark) return;
    const bounds = container.getBoundingClientRect();
    const rect = mark.getBoundingClientRect();
    const top = rect.top < bounds.top + 44 || rect.bottom > bounds.bottom;
    const left = rect.left < bounds.left || rect.right > bounds.right;
    if (top || left) {
      container.scrollBy({
        top: top ? rect.top - bounds.top - bounds.height / 2 : 0,
        left: left ? rect.left - bounds.left - bounds.width / 2 : 0,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    }
  }, [selectedSeq, width]);
  return { viewport, width };
}
