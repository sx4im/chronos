import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { replayCapsule, type FailureCapsule } from "@sx4im/chronos-vitest/engine";
import { retryCapsule, retryOrder } from "../src/demo.js";
import { loadScenario } from "../src/replay.js";

it("replays the exact trace shown on the documentation site", async () => {
  const path = new URL("../../../docs-site/public/retry-42.json", import.meta.url);
  const recording: FailureCapsule = JSON.parse(readFileSync(path, "utf8"));
  expect(await retryCapsule()).toEqual(recording);
  const result = await replayCapsule(recording, retryOrder);
  expect(result.reproduced).toBe(true);
  expect(result.trace.events).toEqual(recording.trace.events);
  const scenario = await loadScenario(fileURLToPath(new URL("retry.mjs", path)));
  const downloaded = await replayCapsule(recording, scenario.body, scenario.netFactory);
  expect(downloaded.reproduced).toBe(true);
});
