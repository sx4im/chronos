// chronos open (§4.2) — launch the time-travel inspector preloaded with a capsule.
//
// The inspector is a Vite + React app built in @sx4im/chronos-inspector (Phase 4) to a
// static `dist/`. This command:
//   1. validates the capsule loads (same `readCapsule` the replay path uses),
//   2. locates the Inspector bundled with the CLI,
//   3. with `serve: true`, serves it over a tiny zero-dependency HTTP server
//      (node:http + node:fs) on a free port, exposing the capsule at `/capsule`
//      so the app's `?capsule=/capsule` bootstrap fetches it. The bin keeps the
//      process alive (the listening server pins the event loop) until Ctrl-C.
//
// No backend, no runtime deps beyond core+vitest — the HTTP server is Node
// built-ins only. And nothing here runs inside a simulation, so real sockets/fs
// are fine (the prime directive only bans them in simulated paths).

import type { Server } from "node:http";
import { inspectorDist, missingInspector } from "./inspectorDist.js";
import { readCapsule, type FailureCapsule } from "@sx4im/chronos-vitest/engine";
import { resolveCapsulePath, capsuleReadError } from "./util.js";
import { serveInspector } from "./server.js";
import { safeText } from "./sanitize.js";

export interface OpenResult {
  exitCode: number;
  message: string;
  /** Only present when a server was started (`serve: true`). */
  url?: string;
  /** Only present when a server was started — the bin keeps it alive. */
  server?: Server;
}

export interface OpenOptions {
  /** Actually serve the inspector over HTTP (the bin sets this; the pure
   * `openCommand(path)` unit-tests with it false so no port is bound). */
  serve?: boolean;
}

export async function openCommand(
  capsulePath: string,
  opts: OpenOptions = {},
): Promise<OpenResult> {
  // Serve the validated snapshot, even if the source file changes later.
  let capsule: FailureCapsule;
  try {
    capsule = await readCapsule(resolveCapsulePath(capsulePath));
  } catch (e) {
    return {
      exitCode: 2,
      message: capsuleReadError(capsulePath, e),
    };
  }

  return openSnapshot(capsule, capsulePath, opts);
}

export async function openSnapshot(
  capsule: FailureCapsule,
  label: string,
  opts: OpenOptions,
): Promise<OpenResult> {
  const seed = capsule.trace.seed;
  const displayPath = safeText(label);
  const distDir = await inspectorDist();
  if (!distDir) {
    return {
      exitCode: opts.serve ? 2 : 0,
      message: `chronos open: ${missingInspector}\n  capsule ready (seed ${seed}): ${displayPath}`,
    };
  }

  if (!opts.serve) {
    return {
      exitCode: 0,
      message:
        `chronos open: capsule ready (seed ${seed}) → ${displayPath}\n` +
        `  inspector found at ${safeText(distDir)}. Run \`chronos open ${displayPath}\` from the bin to serve it.`,
    };
  }

  const { server, port } = await serveInspector(distDir, capsule);
  // Match the bound address even on systems resolving localhost to ::1 first.
  const url = `http://127.0.0.1:${port}/?capsule=%2Fcapsule`;
  return {
    exitCode: 0,
    url,
    server,
    message:
      `Chronos inspector → ${url}\n` +
      `  serving capsule ${displayPath} (seed ${seed}). Ctrl-C to stop.`,
  };
}
