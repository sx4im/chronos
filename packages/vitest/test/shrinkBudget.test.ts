import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  expectInvariant,
  readCapsule,
  replayCapsule,
  runSimTest,
  shrinkCapsule,
  writeCapsuleTo,
  type SimTestBody,
} from "../src/index.js";

const fixture = fileURLToPath(new URL("./fixtures/flush-9.json", import.meta.url));
const scheduled: SimTestBody = (sim) => {
  sim.scheduler.schedule(3, () => expectInvariant("scheduled", () => false));
};
let outDir: string;
beforeEach(() => {
  outDir = mkdtempSync(join(tmpdir(), "chronos-budget-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(outDir, { recursive: true, force: true });
});

describe("shrink budgets", () => {
  it("allows a week of virtual partition time and rejects longer windows before running", async () => {
    const path = fileURLToPath(new URL("./fixtures/partition-week-9.json", import.meta.url));
    const result = await shrinkCapsule(path, scheduled, { outDir });
    expect(result).toMatchObject({ exitCode: 0, reproduced: true, shrunk: true });
    expect((await replayCapsule(result.shrunkPath!, scheduled)).reproduced).toBe(true);

    const capsule = await readCapsule(path);
    capsule.config.chaos.maxPartitionMs++;
    const input = join(outDir, "over-limit.json");
    writeFileSync(input, JSON.stringify(capsule));
    const body = vi.fn();
    await expect(shrinkCapsule(input, body, { outDir })).rejects.toThrow(/maxPartitionMs/);
    await expect(
      runSimTest({ nodes: 2, seeds: [9n], chaos: capsule.config.chaos }, body),
    ).rejects.toThrow(/maxPartitionMs/);
    expect(body).not.toHaveBeenCalled();
  });

  it("reports the best completed probe without saving a partial search", async () => {
    const result = await shrinkCapsule(fixture, scheduled, { outDir, maxRuns: 2 });
    expect(result).toMatchObject({
      exitCode: 2,
      budgetExhausted: "maxRuns",
      runs: 2,
      steps: 2,
      reproduced: true,
      shrunk: false,
      reduced: { maxSteps: 8 },
    });
    expect(result.message).toContain("maxSteps=8");
    expect(readdirSync(outDir)).toEqual([]);
  });

  it("counts the actual steps across probes rather than reserving each maxSteps", async () => {
    const result = await shrinkCapsule(fixture, scheduled, { outDir, maxTotalSteps: 3 });
    expect(result).toMatchObject({
      exitCode: 2,
      budgetExhausted: "maxTotalSteps",
      runs: 4,
      steps: 3,
      reduced: { maxSteps: 4 },
      shrunk: false,
    });
    expect(readdirSync(outDir)).toEqual([]);
  });

  it("caps settle and the final flush together, even if the scenario catches cancellation", async () => {
    let events = 0;
    const result = await shrinkCapsule(
      fixture,
      async (sim) => {
        for (let i = 0; i < 5; i++)
          sim.scheduler.schedule(i, () => {
            events++;
          });
        try {
          await sim.settle();
        } catch {
          expectInvariant("scheduled", () => false);
        }
      },
      { outDir, maxTotalSteps: 2 },
    );
    expect(events).toBe(2);
    expect(result).toMatchObject({
      exitCode: 2,
      budgetExhausted: "maxTotalSteps",
      runs: 1,
      steps: 2,
      reproduced: false,
    });
    expect(readdirSync(outDir)).toEqual([]);
  });

  it("stops between runs at the external deadline without changing simulated time", async () => {
    const controller = new AbortController();
    const deadline = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const result = await shrinkCapsule(fixture, scheduled, {
      outDir,
      timeoutMs: 150,
      onProgress: () => controller.abort(),
    });
    expect(deadline).toHaveBeenCalledWith(150);
    expect(result).toMatchObject({
      exitCode: 2,
      budgetExhausted: "timeoutMs",
      runs: 1,
      steps: 1,
      reproduced: true,
      shrunk: false,
    });
    expect(readdirSync(outDir)).toEqual([]);
  });

  it.each([{ maxRuns: 0 }, { maxTotalSteps: Infinity }, { timeoutMs: 2 ** 31 }])(
    "rejects invalid limits %j",
    async (limits) => {
      await expect(shrinkCapsule(fixture, scheduled, { outDir, ...limits })).rejects.toThrow(
        RangeError,
      );
    },
  );

  it("refuses a stale baseline with the same invariant name and different timing", async () => {
    const result = await shrinkCapsule(
      fixture,
      (sim) => {
        sim.scheduler.schedule(4, () => expectInvariant("scheduled", () => false));
      },
      { outDir },
    );
    expect(result).toMatchObject({ exitCode: 1, runs: 1, reproduced: false });
    expect(readdirSync(outDir)).toEqual([]);
  });

  it("never overwrites an input already named like a shrunk capsule", async () => {
    const input = join(outDir, "9.shrunk.json");
    const original = await readCapsule(fixture);
    await writeCapsuleTo(input, original);
    const result = await shrinkCapsule(input, scheduled);
    expect(result.shrunkPath).not.toBe(input);
    expect(await readCapsule(input)).toEqual(original);
    expect((await replayCapsule(result.shrunkPath!, scheduled)).reproduced).toBe(true);
  });
});
