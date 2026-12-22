import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCapsule } from "@sx4im/chronos-vitest/engine";
import { exportCommand } from "../src/export.js";
import { writeExport } from "../src/exportFile.js";
import { runCommand } from "../src/index.js";
import { testLink } from "./testLink.js";

const fixture = fileURLToPath(new URL("../../vitest/test/fixtures/flush-9.json", import.meta.url));
let dir: string;
let source: string;
let output: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chronos-export-"));
  source = join(dir, "source.json");
  output = join(dir, "report.md");
  copyFileSync(fixture, source);
  vi.stubEnv("CHRONOS_DIR", dir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("export destinations", () => {
  it("protects the source capsule and replaces a regular report", async () => {
    const original = readFileSync(source, "utf8");
    const same = await runCommand("export", [source, "--output", source]);
    expect(same.code).toBe(2);
    expect(same.out).toContain("source capsule");
    expect(readFileSync(source, "utf8")).toBe(original);

    writeFileSync(output, "old report");
    const result = await runCommand("export", [source, "--output=" + output, "-f", "md"]);
    expect(result.code).toBe(0);
    expect(readFileSync(output, "utf8")).toContain("Chronos Simulation Trace Export");
    expect((await runCommand("export", [source, "--format=csv"])).code).toBe(0);
    expect(readFileSync(join(dir, "source.export.csv"), "utf8")).toContain("invariant-violation");
  });

  it("refuses a hard link to the input or another file, preserving both", async () => {
    const other = join(dir, "other.txt");
    writeFileSync(other, "other data");
    for (const file of [source, other]) {
      linkSync(file, output);
      const original = readFileSync(file, "utf8");
      expect((await exportCommand(source, { output })).exitCode).toBe(2);
      expect(readFileSync(file, "utf8")).toBe(original);
      expect(readFileSync(output, "utf8")).toBe(original);
      rmSync(output);
    }
  });

  it(
    "rejects source aliases and dangling symbolic links",
    async (context) => {
      const alias = join(dir, "alias.json");
      testLink(context, source, alias);
      expect((await exportCommand(alias, { output: source })).exitCode).toBe(2);
      const missing = join(dir, "missing");
      testLink(context, missing, output);
      expect((await exportCommand(source, { output })).exitCode).toBe(2);
      expect(existsSync(missing)).toBe(false);
      expect(await readCapsule(source)).toMatchObject({ seed: "9" });
    },
  );

  it("leaves a previous report whole and removes temporary files after a failed batch", async () => {
    writeFileSync(output, "old report");
    function* fail(): Generator<string> {
      yield "a".repeat(65_536);
      throw new Error("render failed");
    }
    await expect(writeExport(source, output, fail())).rejects.toThrow("render failed");
    expect(readFileSync(output, "utf8")).toBe("old report");
    expect(readdirSync(dir).sort()).toEqual(["report.md", "source.json"]);
  });

  it("rejects missing, duplicate and unknown options without creating a default report", async () => {
    for (const args of [
      ["--out"],
      ["--output"],
      ["-f"],
      ["--output="],
      ["--format="],
      ["--output", "--format=csv"],
      ["-o", output, "-o", output],
      ["--format=csv", "-f", "md"],
      ["extra-position"],
    ]) {
      expect((await runCommand("export", [source, ...args])).code).toBe(2);
    }
    expect(readdirSync(dir)).toEqual(["source.json"]);
  });

  it("rejects extra arguments before opening, sharing or rendering any capsule", async () => {
    for (const command of ["trace", "open", "explain", "shrink"]) {
      const result = await runCommand(command, [source, "extra", "unused"]);
      expect(result.code).toBe(2);
      expect(result.server).toBeUndefined();
    }
  });
});

describe("schema-bound export rendering", () => {
  it("keeps partition separators and node markup within the five timeline columns", async () => {
    const capsule = await readCapsule(source);
    capsule.trace.events = [
      { kind: "partition", t: 1, seq: 0, groups: [["A|a"], ["B"]], healAt: 5 },
    ];
    writeFileSync(source, JSON.stringify(capsule));
    expect((await exportCommand(source, { output })).exitCode).toBe(0);
    const row = readFileSync(output, "utf8")
      .split("\n")
      .find((s) => s.includes("Partition"))!;
    expect(row.replace(/\\\|/g, "").split("|")).toHaveLength(7);
    expect(row).toContain("A\\|a");
    expect(row).toContain("healAt=5");
  });

  it("renders only validated fields without leaking metadata or crashing on unrelated objects", async () => {
    const capsule = await readCapsule(source);
    const events = [
      { kind: "timer", t: 1, seq: 0, nodeId: "n", summary: { extra: "PRIVATE" } },
      { kind: "crash", t: 2, seq: 1, nodeId: "n", notes: "PRIVATE" },
      {
        kind: "send",
        t: 3,
        seq: 2,
        from: "n",
        to: "n",
        summary: "sent",
        nodeId: { not: "a string" },
      },
    ];
    writeFileSync(source, JSON.stringify({ ...capsule, trace: { ...capsule.trace, events } }));
    for (const format of ["markdown", "csv"] as const) {
      expect((await exportCommand(source, { format, output })).exitCode).toBe(0);
      const data = readFileSync(output, "utf8");
      expect(data).not.toContain("PRIVATE");
      expect(data).toContain("sent");
    }
  });
});
