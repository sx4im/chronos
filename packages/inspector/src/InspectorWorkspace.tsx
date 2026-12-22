import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { eventKindCounts, findViolation, highlightSeqs, type ParsedCapsule } from "./capsule.js";
import { pairMessages } from "./messages.js";
import { KIND_ORDER, KIND_STYLE } from "./colors.js";
import { Timeline } from "./Timeline.js";
import { SequenceDiagram } from "./SequenceDiagram.js";
import { MetricsDashboard } from "./MetricsDashboard.js";
import { EventControls } from "./EventControls.js";
import { SearchIcon } from "./Icons.js";
import {
  PAGE_SIZE,
  filterEvents,
  pageStart,
  shortcutFor,
  shortcuts,
  stepIndex,
  type View,
} from "./navigation.js";

const views = [
  ["timeline", "Timeline"],
  ["diagram", "Sequence"],
  ["metrics", "Metrics"],
] as const;

export function InspectorWorkspace({
  capsule,
  filename,
}: {
  capsule: ParsedCapsule;
  filename: string;
}): JSX.Element {
  const { nodes, trace, invariant, droppedEvents, truncatedEvents } = capsule;
  const raw = trace.events;
  const [view, setView] = useState<View>("timeline");
  const [kind, setKind] = useState("all");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<number | null>(null);
  const help = useRef<HTMLDialogElement>(null);
  const matches = useMemo(() => filterEvents(raw, kind, query), [raw, kind, query]);
  const counts = useMemo(() => eventKindCounts(raw), [raw]);
  const highlight = useMemo(() => highlightSeqs(raw), [raw]);
  const violation = useMemo(() => findViolation(raw), [raw]);
  const partial = droppedEvents + truncatedEvents > 0;
  const incomplete = partial || trace.result !== "ok" || !!violation;
  const flows = useMemo(() => pairMessages(raw, incomplete), [raw, incomplete]);
  const index = useMemo(() => {
    if (!matches.length) return -1;
    if (selection === null) return 0;
    return Math.max(
      0,
      matches.findIndex((event) => event.seq === selection),
    );
  }, [matches, selection]);
  const selected = matches[index];
  const start = pageStart(index);
  const events = useMemo(() => matches.slice(start, start + PAGE_SIZE), [start, matches]);
  const chartProps = { events, selectedSeq: selected?.seq ?? null, highlight, onSelect: setSelection };

  function clearFilters(): void {
    setKind("all");
    setQuery("");
  }

  function jump(): void {
    clearFilters();
    if (view === "metrics") setView("timeline");
    setSelection(violation?.seq ?? raw.at(-1)?.seq ?? null);
  }

  function step(direction: "next" | "previous" | "first"): void {
    if (view === "metrics") setView("timeline");
    const event = matches[stepIndex(index, matches.length, direction)];
    if (event) setSelection(event.seq);
  }

  useEffect(() => {
    function handleKey(e: KeyboardEvent): void {
      // The docs mount the viewer in a shadow root. The window sees the host as e.target.
      const target = e.composedPath()[0];
      // When the link matrix has focus, leave native keyboard scrolling intact.
      if (
        target instanceof HTMLElement &&
        target.matches(".matrix-scroll") &&
        ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
      )
        return;
      const command = shortcutFor(e, target instanceof HTMLElement ? target : null);
      if (!command || (help.current?.open && command !== "help")) return;
      e.preventDefault();
      if (command === "help") {
        if (help.current?.open) help.current.close();
        else help.current?.showModal();
      } else if (command === "failure") jump();
      else if (command === "next" || command === "previous" || command === "first") step(command);
      else setView(command);
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  });

  return (
    <>
      <header className="trace-header">
        <h2>{filename}</h2>
        <span>
          Seed <code>{capsule.seed}</code>
        </span>
        <span>
          {nodes.length} {nodes.length === 1 ? "node" : "nodes"}
        </span>
        <span>
          {raw.length} {raw.length === 1 ? "event" : "events"}
        </span>
        <button type="button" className="quiet help" onClick={() => help.current?.showModal()}>
          Shortcuts <kbd>?</kbd>
        </button>
      </header>
      <dialog ref={help} aria-labelledby="shortcuts-title">
        <header>
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button type="button" onClick={() => help.current?.close()}>
            Close
          </button>
        </header>
        <dl>
          {shortcuts.map(({ action, keys, label }) => (
            <div key={action}>
              <dt>{label}</dt>
              <dd>
                {keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </dialog>

      {trace.result === "violation" || violation ? (
        <div className="outcome violation">
          <div>
            <strong>Invariant failed</strong>{" "}
            {violation?.kind === "invariant-violation" ? violation.name : invariant.name}
            {invariant.detail && invariant.detail !== "check() returned false" && <p>{invariant.detail}</p>}
          </div>
          {violation && (
            <button type="button" className="quiet" onClick={jump}>
              Jump to violation <kbd>V</kbd>
            </button>
          )}
        </div>
      ) : trace.result === "timeout" ? (
        <div className="outcome warning">
          Step limit reached. The trace is incomplete and liveness checks were skipped.
        </div>
      ) : (
        <div className="outcome passed">Run completed without a recorded violation.</div>
      )}
      {partial && (
        <p className="warning">
          Partial trace. {truncatedEvents} events outside the loaded range, {droppedEvents} malformed events
          skipped. Charts and metrics cover the loaded events only.
        </p>
      )}

      <div className="toolbar">
        <div className="views" role="group" aria-label="Inspector view">
          {views.map(([id, label]) => (
            <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)}>
              {label}
            </button>
          ))}
        </div>
        {view !== "metrics" && (
          <div className="event-search">
            <SearchIcon aria-hidden="true" />
            <input
              type="search"
              className="search-box"
              aria-label="Search events"
              placeholder="Search events"
              title="Search by node, payload, time, event kind or sequence number"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}
      </div>

      {view === "metrics" ? (
        <MetricsDashboard capsule={capsule} flows={flows} counts={counts} />
      ) : (
        <>
          <div className="filters" role="group" aria-label="Event kind">
            <button type="button" aria-pressed={kind === "all"} onClick={() => setKind("all")}>
              All <span>{raw.length}</span>
            </button>
            {KIND_ORDER.filter((key) => counts.has(key)).map((key) => (
              <button type="button" key={key} aria-pressed={kind === key} onClick={() => setKind(key)}>
                <i className="swatch" style={{ background: KIND_STYLE[key].color }} aria-hidden="true" />
                {key === "deliver" ? "Delivery attempts" : KIND_STYLE[key].label} <span>{counts.get(key)}</span>
              </button>
            ))}
          </div>
          {selected ? (
            <>
              <EventControls
                selected={selected}
                index={index}
                length={matches.length}
                onStep={step}
                onScrub={(i) => setSelection(matches[i]!.seq)}
              />
              {view === "timeline" ? (
                <Timeline {...chartProps} />
              ) : (
                <SequenceDiagram {...chartProps} nodes={nodes} flows={flows} />
              )}
            </>
          ) : (
            <div className="load-message" role="status">
              {raw.length === 0 ? (
                "This trace contains no valid events."
              ) : (
                <>
                  No matching events.{" "}
                  <button type="button" onClick={clearFilters}>
                    Clear filters
                  </button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
