import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { DEMO_CAPSULE } from "./demoCapsule.js";
import { loadCapsule, type CapsuleSource } from "./loadCapsule.js";
import { LandingPage } from "./LandingPage.js";
import { InspectorWorkspace } from "./InspectorWorkspace.js";

const demo = { kind: "demo", capsule: DEMO_CAPSULE, filename: "counter-0.json" } as const;

export function App({ header }: { header?: ReactNode }): JSX.Element {
  const [preload] = useState(() => new URLSearchParams(window.location.search).get("capsule"));
  const [source, setSource] = useState<CapsuleSource>(
    preload ? { kind: "loading", filename: preload } : demo,
  );
  const pending = useRef<AbortController | null>(null);

  const open = useCallback(async (input: File | string) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const filename = typeof input === "string" ? input : input.name;
    setSource({ kind: "loading", filename });
    try {
      const capsule = await loadCapsule(input, controller.signal);
      if (!controller.signal.aborted) setSource({ kind: "file", filename, capsule });
    } catch (error) {
      if (controller.signal.aborted) return;
      setSource({ kind: "error", error: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  useEffect(() => {
    if (preload) void open(preload);
    return () => pending.current?.abort();
  }, [open, preload]);

  function showDemo(): void {
    pending.current?.abort();
    setSource(demo);
  }

  return (
    <LandingPage header={header} demo={source.kind === "demo"} onOpen={open} onDemo={showDemo}>
      {source.kind === "loading" ? (
        <p className="load-message" role="status">
          Opening {source.filename}…
        </p>
      ) : source.kind === "error" ? (
        <div className="load-message" role="alert">
          <h2>Could not open the capsule</h2>
          <p>{source.error}</p>
          <p>Choose a Chronos failure capsule JSON file or open the demo to see a working trace.</p>
        </div>
      ) : (
        <InspectorWorkspace capsule={source.capsule} filename={source.filename} />
      )}
    </LandingPage>
  );
}
