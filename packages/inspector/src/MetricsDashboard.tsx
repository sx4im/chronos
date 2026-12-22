import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import type { ParsedCapsule } from "./capsule.js";
import { networkStats, type MessageFlow } from "./messages.js";

interface MetricsProps {
  capsule: ParsedCapsule;
  flows: MessageFlow[];
  counts: Map<string, number>;
}

export function MetricsDashboard({ capsule, flows, counts }: MetricsProps): JSX.Element {
  const { nodes } = capsule;
  const { total, links } = useMemo(() => networkStats(flows), [flows]);
  const matrix = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);
  useEffect(() => {
    const region = matrix.current;
    if (!region) return;
    const observer = new ResizeObserver(() => setScrollable(region.scrollWidth > region.clientWidth));
    observer.observe(region);
    return () => observer.disconnect();
  }, [nodes, total.sends]);
  const crashes = counts.get("crash") ?? 0;
  const restarts = counts.get("restart") ?? 0;
  const partitions = counts.get("partition") ?? 0;
  const percentage = (value: number) =>
    total.sends ? `${((value / total.sends) * 100).toFixed(1)}%` : "N/A";

  return (
    <section className="metrics" aria-label="Trace metrics">
      <dl className="metrics-grid">
        <div>
          <dt>Delivered</dt>
          <dd className="positive">{percentage(total.deliveries)}</dd>
          <dd>
            {total.deliveries} of {total.sends} {total.sends === 1 ? "message" : "messages"}
          </dd>
        </div>
        <div>
          <dt>Dropped</dt>
          <dd className="negative">{percentage(total.drops)}</dd>
          <dd>
            {total.drops} dropped, {total.unresolved} unresolved
          </dd>
        </div>
        <div>
          <dt>Duplicated</dt>
          <dd className="caution">{percentage(total.duplicates)}</dd>
          <dd>
            {total.duplicates} {total.duplicates === 1 ? "message" : "messages"} delivered twice
          </dd>
        </div>
        <div>
          <dt>Faults and recovery</dt>
          <dd>{crashes + restarts + partitions}</dd>
          <dd>
            {crashes} {crashes === 1 ? "crash" : "crashes"}, {restarts}{" "}
            {restarts === 1 ? "restart" : "restarts"}, {partitions}{" "}
            {partitions === 1 ? "partition" : "partitions"}
          </dd>
        </div>
      </dl>

      <h3 id="matrix-title">Messages by link</h3>
      <p>
        Metrics cover all loaded events. Identical messages are paired in send order.
        {total.unresolved > 0 && " Unresolved sends may still be in flight when the trace ends."}
        {scrollable && " Scroll sideways to see all recipients."}
      </p>
      {!nodes.length || !total.sends ? (
        <p>No network links to show.</p>
      ) : (
        <div
          ref={matrix}
          className="matrix-scroll"
          role="region"
          tabIndex={0}
          aria-labelledby="matrix-title"
        >
          <table aria-labelledby="matrix-title">
            <thead>
              <tr>
                <th scope="col">Sender / recipient</th>
                {nodes.map((n) => (
                  <th scope="col" key={n}>
                    {n}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {nodes.map((src) => (
                <tr key={src}>
                  <th scope="row">{src}</th>
                  {nodes.map((dst) => {
                    const stats = links.get(src)?.get(dst);
                    return (
                      <td key={dst}>
                        {stats ? (
                          <>
                            <strong>{stats.sends} sent</strong>
                            <span className="positive">{stats.deliveries} delivered</span>
                            {stats.drops > 0 && <span className="negative">{stats.drops} dropped</span>}
                            {stats.unresolved > 0 && (
                              <span className="caution">{stats.unresolved} unresolved</span>
                            )}
                            {stats.duplicates > 0 && (
                              <span className="caution">{stats.duplicates} duplicated</span>
                            )}
                          </>
                        ) : (
                          "0 sent"
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
