import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InvalidCapsule,
  parseCapsule,
  readBoundedFile,
  readCapsule,
  runSimTest,
  shrinkCapsule,
  writeCapsuleTo,
} from "../src/engine.js";
import { expectInvariant } from "../src/expectInvariant.js";

const fixture = fileURLToPath(new URL("./fixtures/flush-9.json", import.meta.url));
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "chronos-files-"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("capsule file limits", () => {
  it("validates descriptor limits and untrusted text before returning a capsule", async () => {
    const handle = await open(fixture);
    try {
      for (const limit of [-1, NaN, Infinity, 0.5]) {
        await expect(readBoundedFile(handle, limit)).rejects.toThrow(InvalidCapsule);
      }
      expect(parseCapsule(await readBoundedFile(handle, 4096))).toEqual(await readCapsule(fixture));
      expect(() => parseCapsule('{"__proto__":{}}')).toThrow(InvalidCapsule);
    } finally {
      await handle.close();
    }
  });

  it("accepts an exact byte limit and split UTF-8 code points", async () => {
    const path = join(dir, "utf8.json");
    const data = " ".repeat(65_534) + "🌱";
    writeFileSync(path, data);
    const handle = await open(path);
    try {
      expect(await readBoundedFile(handle, Buffer.byteLength(data))).toBe(data);
    } finally {
      await handle.close();
    }
  });

  it("checks the bytes read even if an open file grows after stat", async () => {
    const path = join(dir, "growth.json");
    writeFileSync(path, "{}");
    const handle = await open(path);
    const original = await handle.stat();
    try {
      vi.spyOn(handle, "stat").mockImplementationOnce(async () => {
        appendFileSync(path, " ");
        return original;
      });
      await expect(readBoundedFile(handle, 2)).rejects.toThrow(/2-byte limit/);
    } finally {
      await handle.close();
    }
  });

  it.skipIf(process.platform === "win32")(
    "rejects a pipe without waiting for a writer",
    async () => {
      const pipe = join(dir, "pipe.json");
      execFileSync("mkfifo", [pipe]);
      await expect(readCapsule(pipe)).rejects.toThrow(/regular file/);
    },
    3000,
  );

  it.skipIf(process.platform === "win32")("refuses links and non-regular files", async () => {
    const link = join(dir, "link.json");
    symlinkSync(fixture, link);
    await expect(readCapsule(link)).rejects.toThrow(InvalidCapsule);
    await expect(readCapsule("/dev/null")).rejects.toThrow(/regular file/);
  });
});

describe("capsule output ownership", () => {
  it("preserves a previous capsule when the replacement cannot be replayed", async () => {
    const path = join(dir, "fixture.json");
    const capsule = await readCapsule(fixture);
    await writeCapsuleTo(path, capsule);
    await expect(writeCapsuleTo(path, { ...capsule, maxSteps: 0 })).rejects.toThrow(/maxSteps/);
    expect(await readCapsule(path)).toEqual(capsule);
  });

  it("rejects ambiguous node IDs, malformed versions and backwards timelines at read time", async () => {
    const capsule = await readCapsule(fixture);
    const path = join(dir, "invalid.json");
    const timer = { t: 2, seq: 1, kind: "timer" };
    for (const altered of [
      { nodes: ["n", "n"] },
      { chronosVersion: 5 },
      { trace: { ...capsule.trace, nodes: [] } },
      ...[
        [{ ...timer, seq: -1 }],
        [{ ...timer, seq: 2 ** 53 }],
        [{ ...timer, t: -1 }],
        [timer, { ...timer, seq: 1 }],
        [timer, { ...timer, seq: 2, t: 1 }],
      ].map((events) => ({ trace: { ...capsule.trace, events } })),
    ]) {
      writeFileSync(path, JSON.stringify({ ...capsule, ...altered }));
      await expect(readCapsule(path)).rejects.toThrow(InvalidCapsule);
    }
  });

  it("keeps arbitrary output and shrink directories free of ignore rules", async () => {
    const path = join(dir, "src", "9.json");
    await writeCapsuleTo(path, await readCapsule(fixture));
    const result = await shrinkCapsule(path, (sim) => {
      sim.scheduler.schedule(3, () => expectInvariant("scheduled", () => false));
    });
    expect(result.shrunkPath).toBe(join(dir, "src", "9.shrunk.json"));
    expect(existsSync(join(dir, "src", ".gitignore"))).toBe(false);
    expect(existsSync(join(dir, ".gitignore"))).toBe(false);
  });

  it("ignores only generated failures and preserves existing rules", async () => {
    const path = join(dir, ".gitignore");
    const run = () =>
      runSimTest({ seeds: 1, nodes: 1, chronosDir: dir }, () => {
        expectInvariant("broken", () => false);
      });
    await run();
    expect(readFileSync(path, "utf8")).toBe("/failures/\n");
    writeFileSync(path, "custom\n");
    await run();
    expect(readFileSync(path, "utf8")).toBe("custom\n");
  });
});
