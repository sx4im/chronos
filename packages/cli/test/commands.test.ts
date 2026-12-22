import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Trace, TraceEvent } from "@sx4im/chronos-core";
import { runCommand } from "../src/index.js";
import { compareEvents, diffCommand } from "../src/diff.js";
import { traceMetrics } from "../src/metrics.js";
import { resolveCapsulePath, resolveScenarioPath } from "../src/util.js";
import { testLink } from "./testLink.js";

const dir = mkdtempSync(join(tmpdir(), "chronos-commands-"));
const scenario = join(__dirname, "fixtures", "counterScenario.ts");
const other = join(__dirname, "fixtures", "reliableScenario.ts");
const capsule = join(dir, "failures", "0.json");
const send = { t: 1, seq: 0, kind: "send", from: "a", to: "b", summary: "x" } as const;

beforeAll(async () => {
  vi.stubEnv("CHRONOS_DIR", dir);
  vi.stubEnv("CHRONOS_SEED", "");
  vi.stubEnv("CHRONOS_MAX_SEEDS", "");
  const result = await runCommand("sweep", [scenario, "--seeds", "2", "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.out!)).toMatchObject({ runs: 2, firstCapsulePath: capsule });
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("MCP arguments", () => {
  it("requires an explicit directory before exposing files", async () => {
    expect(await runCommand("mcp", [])).toEqual({ mcp: {} });
    expect(await runCommand("mcp", ["--dir", dir])).toEqual({ mcp: { directory: dir } });
    for (const args of [["--dir"], [dir], ["--dir", ""], ["--dir", "--open"], ["--dir", dir, "x"]]) {
      expect((await runCommand("mcp", args)).code).toBe(2);
    }
  });
});

describe("demo", () => {
  it("shows a failing retry and a matching replay without a project", async () => {
    const first = await runCommand("demo", []);
    expect(first.code).toBe(0);
    expect(first.out).toContain("retry order-7");
    expect(first.out).toContain("Violation: one order per request");
    expect(first.out).toMatch(/Replay matched all \d+ events/);
    expect(await runCommand("demo", [])).toEqual(first);
    expect((await runCommand("demo", ["--bogus"])).code).toBe(2);
  });

  it("fails visibly if the requested UI is not installed", async () => {
    const previous = process.env.CHRONOS_INSPECTOR_DIST;
    process.env.CHRONOS_INSPECTOR_DIST = dir;
    try {
      const result = await runCommand("demo", ["--open"]);
      expect(result.code).toBe(2);
      expect(result.out).toContain("Inspector assets are missing");
    } finally {
      if (previous === undefined) delete process.env.CHRONOS_INSPECTOR_DIST;
      else process.env.CHRONOS_INSPECTOR_DIST = previous;
    }
  });
});

describe("CI output", () => {
  it("can fail a CI sweep on a violation without changing survey mode", async () => {
    for (const flags of [[], ["--json"]]) {
      const result = await runCommand("sweep", [scenario, "2", "--fail-on-violation", ...flags]);
      expect(result.code).toBe(1);
      if (flags.length) expect(JSON.parse(result.out!).violating).toContain("0");
      const clean = await runCommand("sweep", [other, "2", "--fail-on-violation", ...flags]);
      expect(clean.code).toBe(0);
    }
  });

  it("keeps permissions to read capsules separate from executing outside scenarios", () => {
    const file = join(tmpdir(), "outside-project.mjs");
    const previous = process.env.CHRONOS_ALLOW_OUTSIDE_CAPSULES;
    const trusted = process.env.CHRONOS_ALLOW_OUTSIDE_SCENARIOS;
    try {
      process.env.CHRONOS_ALLOW_OUTSIDE_CAPSULES = "1";
      delete process.env.CHRONOS_ALLOW_OUTSIDE_SCENARIOS;
      expect(resolveCapsulePath(file)).toBeTruthy();
      expect(() => resolveScenarioPath(file)).toThrow(/CHRONOS_ALLOW_OUTSIDE_SCENARIOS/);
      process.env.CHRONOS_ALLOW_OUTSIDE_SCENARIOS = "1";
      expect(resolveScenarioPath(file)).toBe(file);
    } finally {
      if (previous === undefined) delete process.env.CHRONOS_ALLOW_OUTSIDE_CAPSULES;
      else process.env.CHRONOS_ALLOW_OUTSIDE_CAPSULES = previous;
      if (trusted === undefined) delete process.env.CHRONOS_ALLOW_OUTSIDE_SCENARIOS;
      else process.env.CHRONOS_ALLOW_OUTSIDE_SCENARIOS = trusted;
    }
  });

  it("outputs stats without the banner, including when colors are forced", async () => {
    vi.stubEnv("FORCE_COLOR", "1");
    const result = await runCommand("stats", [capsule, "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out!)).toMatchObject({
      seed: "0", result: "violation", network: { sent: 9 }, counts: { send: 9 },
    });
    expect(result.out).not.toContain("\x1b");
  });

  it("keeps paths and module contents out of scenario import errors", async () => {
    const outside = join(tmpdir(), "private-project", "outside.mjs");
    const broken = join(dir, "broken.mjs");
    writeFileSync(broken, 'throw new Error("private module details")');
    for (const path of [outside, join(dir, "missing.mjs"), broken]) {
      for (const cmd of ["sweep", "replay", "shrink"]) {
        const result = await runCommand(cmd, cmd === "sweep" ? [path] : [capsule, path]);
        expect(result.code).toBe(2);
        const message = result.err ?? result.out;
        expect(message).toContain("could not import scenario");
        expect(message).not.toContain("private-project");
        expect(message).not.toContain("private module details");
        expect(message).not.toContain(dir);
        if (path === outside) expect(message).toContain("CHRONOS_ALLOW_OUTSIDE_SCENARIOS");
      }
    }
  });

  it("distinguishes inspection from reproduction and divergence", async () => {
    for (const [paths, code, attempted, reproduced] of [
      [[], 0, false, false],
      [[scenario], 0, true, true],
      [[other], 1, true, false],
    ] as const) {
      const result = await runCommand("replay", ["--json", capsule, ...paths]);
      expect(result.code).toBe(code);
      expect(JSON.parse(result.out!)).toMatchObject({ seed: "0", attempted, reproduced });
    }
  });

  it("keeps argument errors machine-readable for JSON consumers", async () => {
    for (const cmd of ["stats", "replay", "sweep"]) {
      const result = await runCommand(cmd, ["--json"]);
      expect(result.code).toBe(2);
      expect(result.err).toBeUndefined();
      expect(JSON.parse(result.out!)).toEqual({ error: expect.stringContaining(cmd) });
    }
    const invalid = await runCommand("sweep", [scenario, "--seeds", "0", "--json"]);
    expect(invalid.code).toBe(2);
    expect(JSON.parse(invalid.out!).error).toContain("positive integer");
  });

  it("signals bad paths and invalid options", async () => {
    for (const cmd of ["stats", "replay", "sweep"]) {
      const r = await runCommand(cmd, ["does-not-exist.json", "--json"]);
      expect(r.code).toBe(2);
      expect(JSON.parse(r.out!).error).toBeTruthy();
    }
    expect((await runCommand("demo", ["--json"])).code).toBe(2);
    for (const args of [["--seeds"], ["--seeds=8=3"], ["2", "3"], ["1e3"]]) {
      expect((await runCommand("sweep", [scenario, ...args])).code).toBe(2);
    }
  });
});

describe("chronos diff", () => {
  it("matches identical trace events and detects early divergence or trailing events", async () => {
    const equal = await runCommand("diff", [capsule, capsule]);
    expect(equal.code).toBe(0);
    expect(equal.out).toBe("✔ Traces are bit-for-bit identical (16 events compared)\n");
    const diff = compareEvents([send], [{ ...send, summary: "y", t: 2 }]);
    expect(diff.exitCode).toBe(1);
    expect(diff.message).toContain("Event #0: A = send at 1 ms, B = send at 2 ms");
    expect(diff.message).toContain('summary: "x" → "y"');
    expect(diff.firstDifference).toBe(0);
    expect(compareEvents([send], []).message).toContain("end of trace");
    expect(compareEvents([], [send]).exitCode).toBe(1);
  });

  it("rejects invalid, missing and outside paths", async () => {
    const invalid = join(dir, "invalid.json");
    writeFileSync(invalid, "{}");
    expect((await diffCommand(capsule, invalid)).exitCode).toBe(2);
    expect((await diffCommand(join(dir, "missing"), capsule)).exitCode).toBe(2);
    expect((await diffCommand(join(tmpdir(), "out-of-root.json"), capsule)).message).toContain("outside");
    expect((await runCommand("diff", [capsule])).code).toBe(2);
  });
});

describe("message metrics", () => {
  function trace(events: TraceEvent[], result: Trace["result"] = "violation"): Trace {
    return { result, events, seed: "42", config: {}, nodes: ["a", "b"] };
  }

  it("pairs identical summaries in FIFO order without conflating routes", () => {
    const delivery = { ...send, kind: "deliver", t: 5 } as const;
    const { network } = traceMetrics(trace([
      send, { ...send, t: 3 }, delivery, { ...delivery, t: 6 }, { ...delivery, t: 7 },
      { ...send, from: "a->b", to: "c" }, { ...delivery, from: "a", to: "b->c" },
    ]));
    expect(network).toMatchObject({
      sent: 3, delivered: 2, duplicates: 2, dropped: 0, pending: 1,
      latencyMs: { min: 3, max: 4, average: 3.5 },
    });
  });

  it("keeps in-flight messages separate from confirmed losses", () => {
    const sends = [send, { ...send, summary: "dropped x" }];
    expect(traceMetrics(trace(sends, "timeout")).network).toMatchObject({ dropped: 1, pending: 1 });
    expect(traceMetrics(trace(sends, "ok")).network).toMatchObject({ dropped: 2, pending: 0 });
  });
});

describe("static check", () => {
  it("flags Node and Web Crypto entropy sources, including .cts and .mts files", async () => {
    for (const ext of ["cts", "mts", "cjs"]) {
      const folder = mkdtempSync(join(dir, "source-"));
      writeFileSync(join(folder, "worker." + ext), [
        'import { randomUUID, randomBytes } from "node:crypto";',
        'const id = randomUUID();',
        'const rand = randomBytes(8);',
        'crypto.getRandomValues(bytes);',
        'globalThis.crypto.randomUUID();',
        'crypto.webcrypto.getRandomValues(bytes);',
        'crypto.randomUUIDv7();',
        'env.uuid();',
        'env.random();',
      ].join("\n"));
      const result = await runCommand("check", [folder]);
      expect(result.code).toBe(1);
      expect(result.out).toContain("6 potential DST");
      expect(result.out).toContain("env.uuid()");
    }
  });

  it("reports missing paths", async () => {
    const missing = join(dir, "missing.ts");
    expect((await runCommand("check", [missing])).code).toBe(2);
  });

  it("refuses symlinks passed as direct input", async (context) => {
    const link = join(dir, "link-source.ts");
    testLink(context, scenario, link);
    expect((await runCommand("check", [link])).code).toBe(2);
  });
});
