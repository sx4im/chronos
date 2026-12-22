import { useMemo, useState, type JSX } from "react";
import { describeEvent, partitionSpans, timeBounds } from "./capsule.js";
import { timeAxis, timeLabel, useChart, type ChartProps } from "./chart.js";
import { eventStyle, KIND_ORDER, KIND_STYLE } from "./colors.js";
import type { TraceEvent } from "./types.js";

const TOP = 30;
const ROW = 42;

// Coincident events share one selectable marker. Repeated clicks cycle
// through the bucket in trace order, just like the keyboard and scrubber.
function groupEvents(events: TraceEvent[]): TraceEvent[][] {
  const buckets = new Map<string, TraceEvent[]>();
  for (const event of events) {
    const key = `${event.kind}/${event.t}`;
    const bucket = buckets.get(key) ?? [];
    bucket.push(event);
    buckets.set(key, bucket);
  }
  return [...buckets.values()];
}

export function Timeline({ events, selectedSeq, highlight, onSelect }: ChartProps): JSX.Element {
  const [zoom, setZoom] = useState(1);
  const { viewport, width: available } = useChart(selectedSeq);
  const { tMin, tMax } = useMemo(() => timeBounds(events), [events]);
  const spans = useMemo(() => partitionSpans(events), [events]);
  const groups = useMemo(() => groupEvents(events), [events]);
  const rows = KIND_ORDER.filter((kind) => events.some((e) => e.kind === kind));
  const width = Math.max(160, available) * zoom;
  const left = available < 500 ? 78 : 96;
  const right = available < 500 && timeLabel(tMax).length <= 4 ? 20 : 44;
  const height = TOP + ROW * rows.length + 10;
  const axis = timeAxis(tMin, tMax, width - left - right);
  const x = (t: number) => left + axis.position(t);
  const y = (row: number) => TOP + ROW * (row + 0.5);
  const selected = events.find((e) => e.seq === selectedSeq);
  const failure = events.find((e) => e.kind === "invariant-violation");

  return (
    <section className="chart" aria-label="Event timeline">
      <div className="chart-toolbar">
        <span>Virtual time (ms)</span>
        <label>
          Zoom
          <input
            type="range"
            min={1}
            max={8}
            value={zoom}
            onChange={(e) => setZoom(e.target.valueAsNumber)}
          />
          {zoom}×
        </label>
      </div>
      <div className="chart-scroll" ref={viewport}>
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Event kinds by virtual time. Use the scrubber to inspect each event."
          onClick={(e) => {
            const pointer = e.clientX - e.currentTarget.getBoundingClientRect().left;
            const nearest = events.reduce((best, event) =>
              Math.abs(x(event.t) - pointer) < Math.abs(x(best.t) - pointer) ? event : best,
            );
            onSelect(nearest.seq);
          }}
        >
          {rows.map((kind, i) => (
            <g key={kind}>
              <text x={10} y={y(i) + 4} className="lane-label">
                {KIND_STYLE[kind].label}
              </text>
              <line x1={left} x2={width - right} y1={y(i)} y2={y(i)} className="grid" />
            </g>
          ))}
          {axis.ticks.map((tick) => (
            <g key={tick}>
              <text x={x(tick)} y={18} textAnchor="middle" className="tick">
                {timeLabel(tick)}
              </text>
              <line x1={x(tick)} x2={x(tick)} y1={TOP} y2={height} className="grid vertical" />
            </g>
          ))}
          {spans.map(({ event, start, end }) => (
            <rect
              className="partition-band"
              key={event.seq}
              x={x(start)}
              y={TOP}
              width={Math.max(2, x(end) - x(start))}
              height={height - TOP}
            />
          ))}
          {failure && (
            <line className="failure-line" x1={x(failure.t)} x2={x(failure.t)} y1={TOP} y2={height} />
          )}
          {selected && (
            <line className="playhead" x1={x(selected.t)} x2={x(selected.t)} y1={TOP} y2={height} />
          )}
          {groups.map((bucket) => {
            const event = bucket[0]!;
            const active = bucket.findIndex((ev) => ev.seq === selectedSeq);
            const next = bucket[(active + 1) % bucket.length]!;
            const nearby = bucket.some((ev) => highlight.has(ev.seq));
            const clustered = bucket.length > 1;
            const compact = available < 320 && !clustered;
            const r = clustered ? 11 : compact ? 5 : 6;
            const count = clustered ? ` · ${bucket.length} events, click to cycle` : "";
            return (
              <g
                key={event.seq}
                transform={`translate(${x(event.t)}, ${y(rows.indexOf(event.kind))})`}
                className="marker"
                data-selected={active >= 0}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(next.seq);
                }}
              >
                <title>{`${event.t} ms · ${describeEvent(bucket[active] ?? event)}${count}`}</title>
                <circle r={15} fill="transparent" />
                {nearby && <circle r={r + (compact ? 3 : 5)} className="near-failure" />}
                <circle r={r} fill={eventStyle(bucket[active] ?? event).color} className="marker-dot" />
                {clustered && (
                  <text textAnchor="middle" y={3.5} className="marker-count">
                    {bucket.length}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <p className="chart-note">
        {groups.length < events.length &&
          "Select a numbered marker to cycle through events at the same time. "}
        {failure && "Rings mark the violation and up to five preceding events."}
      </p>
    </section>
  );
}
