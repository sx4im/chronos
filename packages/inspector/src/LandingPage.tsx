import { useRef, useState, type JSX, type ReactNode } from "react";
import { CHRONOS_VERSION } from "./version.js";
import { ThemeSelect } from "./ThemeSelect.js";
import { ChronosLogo } from "./ChronosLogo.js";
import { GithubIcon, ChevronDownIcon } from "./Icons.js";

interface LandingProps {
  demo: boolean;
  onOpen: (file: File) => void;
  onDemo: () => void;
  children: ReactNode;
}

export function LandingPage({ demo, onOpen, onDemo, children }: LandingProps): JSX.Element {
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const workspace = useRef<HTMLElement>(null);

  function inspectDemo(): void {
    workspace.current?.focus({ preventScroll: true });
    workspace.current?.scrollIntoView({ block: "start" });
  }

  function open(file: File | undefined): void {
    if (!file) return;
    onOpen(file);
    workspace.current?.focus();
  }

  return (
    <div
      className="landing-page"
      onDragOver={(e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes("Files")) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) {
          setDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        open(e.dataTransfer.files[0]);
      }}
    >
      {dragging && <div className="drop-overlay">Drop a capsule JSON file to inspect it</div>}
      <input
        type="file"
        ref={picker}
        accept=".json,application/json"
        aria-label="Capsule JSON file"
        hidden
        onChange={(e) => {
          open(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <a className="skip-link" href="#workspace">
        Skip to the trace
      </a>
      <nav className="top-nav" aria-label="Main">
        <div className="nav-brand">
          <ChronosLogo size={27} />
          Chronos <span className="nav-version">v{CHRONOS_VERSION}</span>
        </div>
        <div className="nav-links">
          <a href="https://docs-site-chronos.vercel.app/guide/quickstart" target="_blank" rel="noreferrer">
            Quickstart
          </a>
          <a href="https://github.com/sx4im/chronos" target="_blank" rel="noreferrer" aria-label="GitHub">
            <GithubIcon aria-hidden="true" />
            <span>GitHub</span>
          </a>
          <ThemeSelect />
        </div>
      </nav>

      <main>
        <div className={demo ? "intro" : "intro compact"}>
          <div>
            <h1>Trace inspector</h1>
            {demo && (
              <p>In this recorded demo, dropped and duplicate messages leave three counters out of sync.</p>
            )}
          </div>
          <div className="file-actions">
            <button type="button" className="btn-primary" onClick={() => picker.current?.click()}>
              Open capsule
            </button>
            {demo ? (
              <button type="button" className="quiet" onClick={inspectDemo}>
                Inspect demo <ChevronDownIcon aria-hidden="true" />
              </button>
            ) : (
              <button type="button" onClick={onDemo}>
                Load demo
              </button>
            )}
          </div>
        </div>

        <section
          className="workspace"
          aria-label="Time-travel inspector"
          id="workspace"
          tabIndex={-1}
          ref={workspace}
        >
          {children}
        </section>
        <p className="file-hint">
          Drop a capsule JSON file anywhere to open it. Your file stays in this browser.
        </p>
      </main>
    </div>
  );
}
