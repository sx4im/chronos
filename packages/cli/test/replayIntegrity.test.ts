import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCapsule, runSimTest, type SimTestBody } from "@sx4im/chronos-vitest/engine";
import { exportCommand } from "../src/export.js";
import { openCommand } from "../src/open.js";
import { replayCommand } from "../src/replay.js";
import { shrinkCommand } from "../src/shrink.js";
import { statsCommand } from "../src/stats.js";
import { sweepCommand, sweepSeeds } from "../src/sweep.js";
import { traceCommand } from "../src/trace.js";
import { CapsulePathRefused, resolveCapsulePath } from "../src/util.js";
import { testLink } from "./testLink.js";

let root: string;
let dir: string;
let path: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "chronos-snapshot-"));
  dir = join(root, "allowed");
  vi.stubEnv("CHRONOS_DIR", dir);
  vi.stubEnv("CHRONOS_SEED", undefined);
  vi.stubEnv("CHRONOS_CAPSULE_DIR", undefined);
  vi.stubEnv("CHRONOS_ALLOW_OUTSIDE_CAPSULES", undefined);
  const result = await runSimTest({ seeds: [9n], nodes: 1, maxSteps: 16 }, (sim) => {
    sim.scheduler.schedule(3, () => {});
    sim.addInvariant({ name: "scheduled", kind: "safety", check: () => false });
  });
  path = result.capsulePath!;
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("one validated capsule snapshot", () => {
  it("replays the selected snapshot even if importing the scenario replaces the file", async () => {
    const scenario = join(dir, "scenario.mjs");
    writeFileSync(
      scenario,
      `
      import { writeFileSync } from "node:fs";
      writeFileSync(${JSON.stringify(path)}, "{}");
      export function body(sim) {
        sim.scheduler.schedule(3, () => {});
        sim.addInvariant({ name: "scheduled", kind: "safety", check: () => false });
      }
    `,
    );
    expect(await replayCommand(path, scenario)).toMatchObject({ exitCode: 0, reproduced: true });
    expect(readFileSync(path, "utf8")).toBe("{}");
  });

  it("serves the validated capsule after the original file changes", async () => {
    const dist = join(dir, "dist");
    mkdirSync(dist);
    writeFileSync(join(dist, "index.html"), "<!doctype html>");
    vi.stubEnv("CHRONOS_INSPECTOR_DIST", dist);
    const snapshot = await readCapsule(path);
    const result = await openCommand(path, { serve: true });
    try {
      expect(result.exitCode).toBe(0);
      writeFileSync(path, "{}");
      // Leave no pooled connection or idle timers for the next strict run.
      const data = await new Promise<string>((resolve, reject) => {
        get(new URL("/capsule", result.url), { agent: false }, (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => {
            body += chunk;
          });
          response.on("end", () => resolve(body));
          response.on("error", reject);
        }).on("error", reject);
      });
      expect(JSON.parse(data)).toEqual(snapshot);
    } finally {
      const { server } = result;
      if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("accepts a configured root alias and its canonical path while denying escapes", async (context) => {
    const alias = join(root, "alias");
    const other = join(root, "outside");
    mkdirSync(other);
    writeFileSync(join(other, "9.json"), readFileSync(path));
    testLink(context, dir, alias, "dir");
    testLink(context, other, join(dir, "exit"), "dir");
    vi.stubEnv("CHRONOS_DIR", alias);

    const canonical = realpathSync(path);
    for (const file of [join(alias, relative(dir, path)), canonical]) {
      expect(resolveCapsulePath(file)).toBe(canonical);
      expect((await replayCommand(file)).exitCode).toBe(0);
    }
    for (const file of [
      join(other, "9.json"),
      join(alias, "exit", "9.json"),
      join(realpathSync(dir), "exit", "9.json"),
    ]) {
      expect(() => resolveCapsulePath(file)).toThrow(CapsulePathRefused);
    }
  });

  it(
    "keeps reads confined and allows verified in-root aliases",
    async (context) => {
      const local = join(dir, "local.json");
      testLink(context, path, local);
      expect((await traceCommand(local)).exitCode).toBe(0);
      expect((await exportCommand(path, { output: local })).exitCode).toBe(2);
      const outside = join(root, "outside.json");
      const alias = join(dir, "alias.json");
      writeFileSync(outside, readFileSync(path));
      testLink(context, outside, alias);
      for (const result of [
        await replayCommand(alias),
        await traceCommand(alias),
        await statsCommand(alias),
        await exportCommand(alias),
        await openCommand(alias),
        await shrinkCommand(alias),
      ]) {
        expect(result.exitCode).toBe(2);
        expect(JSON.stringify(result)).not.toContain(basename(root));
        expect(JSON.stringify(result)).not.toContain("scheduled");
      }
      vi.stubEnv("CHRONOS_ALLOW_OUTSIDE_CAPSULES", "1");
      expect((await replayCommand(alias)).exitCode).toBe(0);
    },
  );
});

describe("explicit run outcomes", () => {
  const timed: SimTestBody = (sim) => {
    sim.scheduler.schedule(1, () => {});
    sim.scheduler.schedule(2, () => {});
  };

  it("displays the number of timed-out safety seeds and identifies skipped liveness checks", async () => {
    const opts = { seeds: [4n, 7n], nodes: 1, maxSteps: 1 };
    const safety = await sweepSeeds({ ...opts, body: timed });
    expect(safety).toMatchObject({ exitCode: 0, timedOut: [4n, 7n], livenessSkipped: [] });
    expect(safety.message).toContain("2 reached maxSteps");
    const incomplete = await sweepSeeds({
      ...opts,
      body: (sim) => {
        sim.addInvariant({ name: "eventually", kind: "liveness", check: () => true });
        return timed(sim);
      },
    });
    expect(incomplete).toMatchObject({ exitCode: 1, livenessSkipped: [4n, 7n], violating: [] });
    expect(incomplete.message).toContain("skipped liveness");
  });

  it("distinguishes an exception in the scenario from a replay mismatch or read error", async () => {
    const scenario = join(dir, "throw.mjs");
    writeFileSync(
      scenario,
      'export const nodes = 1; export function body() { throw new Error("broken\\x1b[31m"); }',
    );
    for (const result of [
      await sweepCommand(scenario, 1),
      await shrinkCommand(path, scenario),
      await replayCommand(path, scenario),
    ]) {
      expect(result.exitCode).toBe(2);
      expect(result.message).toContain("broken");
      expect(result.message).not.toContain("\x1b");
      expect(result.message).not.toContain("could not read capsule");
    }
  });
});
