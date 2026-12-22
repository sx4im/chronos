import type { JSX } from "react";
import { CHRONOS_VERSION } from "./version.js";
import { ThemeToggle } from "./ThemeToggle.js";
import { ChronosLogo } from "./ChronosLogo.js";
import { GithubIcon } from "./Icons.js";

export function StandaloneNav(): JSX.Element {
  return (
    <>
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
          <ThemeToggle />
        </div>
      </nav>
    </>
  );
}
