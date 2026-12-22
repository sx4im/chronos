import { useMemo, useState, type JSX } from "react";
import { describeEvent } from "./capsule.js";
import { timeLabel, useChart, type ChartProps } from "./chart.js";
import { eventStyle } from "./colors.js";
import { deliveryAttempts, indexFlows, isPartitionDrop, type MessageFlow } from "./messages.js";
import { sequenceRows } from "./sequence.js";
import { CopyMermaid } from "./CopyMermaid.js";

const HEADER = 40;

interface SequenceProps extends ChartProps {
  nodes: string[];
  flows: MessageFlow[];
}

export function SequenceDiagram({
  events,
  nodes,
  selectedSeq,
  highlight,
  onSelect,
  flows,
}: SequenceProps): JSX.Element {
  const [spacing, setSpacing] = useState(32);
  const { viewport, width: available } = useChart(selectedSeq);
  const bySeq = useMemo(() => indexFlows(flows), [flows]);
  const rows = useMemo(() => sequenceRows(events, bySeq), [events, bySeq]);
  const indices = new Map(nodes.map((id, index) => [id, index]));
  const unknown = rows.some(
    ({ event: e }) =>
      ("nodeId" in e && e.nodeId !== undefined && !indices.has(e.nodeId)) ||
      ("from" in e && (!indices.has(e.from) || !indices.has(e.to))),
  );
  const lanes = unknown || !nodes.length ? [...nodes, "Other"] : nodes;
  const compact = available < 500 && lanes.every((id) => id.length <= 7);
  const left = compact && rows.every(({ event }) => timeLabel(event.t).length <= 4) ? 46 : 84;
  const laneWidth = Math.max(compact ? 70 : 114, (available - left - 4) / lanes.length);
  const width = left + lanes.length * laneWidth;
  const height = (rows.length + 1) * spacing;
  const lane = (i: number) => left + (i + 0.5) * laneWidth;
  const x = (id: string) => lane(indices.get(id) ?? nodes.length);
  const positions = new Map(rows.map(({ event }, i) => [event.seq, (i + 1) * spacing]));
  const y = (seq: number) => positions.get(seq)!;

  return (
    <section className="chart" aria-label="Sequence diagram">
      <div className="chart-toolbar">
        <label>
          Row spacing
          <input
            type="range"
            min={24}
            max={64}
            step={4}
            value={spacing}
            onChange={(e) => setSpacing(e.target.valueAsNumber)}
          />
        </label>
        <CopyMermaid rows={rows} bySeq={bySeq} />
      </div>
      {width > available && <p className="scroll-hint">Scroll sideways to see more nodes.</p>}
      <div
        className="chart-scroll sequence-scroll"
        ref={viewport}
        role="region"
        aria-label="Scrollable sequence diagram"
        tabIndex={0}
      >
        <svg width={width} height={HEADER} className="sequence-head" aria-hidden="true">
          <text x={12} y={25} className="tick">
            ms
          </text>
          {lanes.map((id, i) => (
            <text key={i} x={lane(i)} y={25} textAnchor="middle" className="lane-label">
              <title>{id}</title>
              {id.length > 12 ? id.slice(0, 11) + "…" : id}
            </text>
          ))}
        </svg>
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Messages and node activity in trace order"
        >
          {lanes.map((_, i) => (
            <line key={i} x1={lane(i)} x2={lane(i)} y1={0} y2={height} className="grid vertical" />
          ))}
          {rows.map(({ event, selectSeq }) => {
            const row = y(event.seq);
            const isActive = event.seq === selectedSeq;
            const violation = event.kind === "invariant-violation";
            const partition = event.kind === "partition";
            const cx =
              "from" in event
                ? x(event.kind === "send" ? event.from : event.to)
                : "nodeId" in event && event.nodeId !== undefined
                  ? x(event.nodeId)
                  : left;
            const style = eventStyle(event);
            const flow = bySeq.get(event.seq);
            const attempts = event.kind === "send" && flow ? deliveryAttempts(flow) : [];
            const flowSelected = flow && selectedSeq !== null && bySeq.get(selectedSeq) === flow;
            const context = selectSeq !== event.seq;
            return (
              <g key={event.seq} className="marker" onClick={() => onSelect(selectSeq)}>
                <title>{`seq ${event.seq} · ${event.t} ms · ${describeEvent(event)}`}</title>
                <rect
                  x={0}
                  width={width}
                  y={row - spacing / 2}
                  height={spacing}
                  className={
                    violation
                      ? "violation-band"
                      : partition
                        ? "partition-band"
                        : isActive
                          ? "selected-band"
                          : "row-target"
                  }
                />
                <text x={8} y={row + 4} className="tick">
                  {timeLabel(event.t)}
                </text>
                {event.kind === "send" && flow && (
                  <g className={flowSelected ? "active-flow" : "flow"}>
                    {attempts.length === 0 && (
                      <Arrow
                        from={cx}
                        to={x(event.to)}
                        y1={row}
                        y2={row + 8}
                        lost={flow.status !== "unresolved"}
                        pending={flow.status === "unresolved"}
                      />
                    )}
                    {attempts.map((delivery, i) => (
                      <Arrow
                        key={delivery.seq}
                        from={cx}
                        to={x(event.to)}
                        y1={row}
                        y2={y(delivery.seq)}
                        lost={isPartitionDrop(delivery)}
                        duplicate={i > 0 && flow.status === "duplicated"}
                      />
                    ))}
                  </g>
                )}
                <g
                  data-selected={isActive}
                  className={context ? "context-mark" : ""}
                  transform={`translate(${cx}, ${row})`}
                >
                  {highlight.has(event.seq) && <circle r={11} className="near-failure" />}
                  <circle r={6} className="marker-dot" fill={style.color} />
                  {event.kind !== "deliver" && event.kind !== "send" && (
                    <text x={14} y={4} className="lane-label">
                      {style.label}
                    </text>
                  )}
                </g>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="chart-note">
        Solid arrows show deliveries. Dashed arrows show extra deliveries. A red cross marks a blocked
        or dropped copy. An amber circle marks an unresolved send.
        {rows.length > events.length && " Faded markers show the other end of a matching message."}
      </p>
    </section>
  );
}

function Arrow({
  from,
  to,
  y1,
  y2,
  lost,
  pending,
  duplicate,
}: {
  from: number;
  to: number;
  y1: number;
  y2: number;
  lost?: boolean;
  pending?: boolean;
  duplicate?: boolean;
}): JSX.Element {
  const self = from === to;
  const sign = from <= to ? 1 : -1;
  const end = self ? to - 10 : to - sign * 10;
  const d = self
    ? `M${from} ${y1} C${from - 48} ${y1}, ${from - 48} ${y2}, ${end} ${y2}`
    : `M${from} ${y1} C${from} ${y2}, ${to - sign * 56} ${y2}, ${end} ${y2}`;
  return (
    <g className={lost ? "lost" : pending ? "pending" : duplicate ? "duplicate" : ""}>
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeDasharray={lost || pending || duplicate ? "5 4" : undefined}
      />
      {pending ? (
        <circle cx={end} cy={y2} r={4} fill="none" stroke="currentColor" />
      ) : lost ? (
        <path d={`M${end - 4} ${y2 - 4}l8 8m0 -8l-8 8`} stroke="currentColor" />
      ) : (
        <path d={`M${end} ${y2}l${-sign * 8} -4v8z`} fill="currentColor" />
      )}
    </g>
  );
}
