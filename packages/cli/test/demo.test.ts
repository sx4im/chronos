import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { replayCapsule, type FailureCapsule } from "@sx4im/chronos-vitest/engine";
import { retryOrder } from "../src/demo.js";

it("replays the exact trace shown on the documentation site", async () => {
  const path = new URL("../../../docs-site/public/retry-42.json", import.meta.url);
  const recording: FailureCapsule = JSON.parse(readFileSync(path, "utf8"));
  const result = await replayCapsule(recording, retryOrder);
  expect(result.reproduced).toBe(true);
  expect(result.trace.events).toEqual(recording.trace.events);
});
