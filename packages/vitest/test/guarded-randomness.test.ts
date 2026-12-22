import {
  randomBytes,
  randomUUID,
  getRandomValues,
  randomFillSync,
  webcrypto,
  randomInt,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { it, expect, vi, afterEach } from "vitest";
import { Simulator, installGuards, StrictModeViolation, InvariantViolated } from "@sx4im/chronos-core";
import { RealEnv } from "../../core/src/real.js";
import { executeScenario, replayCapsule, parseCapsule } from "../src/engine.js";

afterEach(() => vi.unstubAllEnvs());

const sim = () => new Simulator({ nodes: ["a"], seed: 42n, maxSteps: 10 });
const real = new RealEnv({ nodeId: "prod", transport: { send() {}, onReceive() {} } });

it("blocks named imports and Web Crypto in throw mode, restoring on failure", async () => {
  vi.stubEnv("CHRONOS_STRICT", "throw");
  const original = randomUUID;
  const calls = [
    () => randomUUID(),
    () => randomBytes(8),
    () => getRandomValues(new Uint32Array(1)),
    () => randomFillSync(new Uint8Array(3)),
    () => randomInt(4),
    () => webcrypto.randomUUID(),
    () => globalThis.crypto.getRandomValues(new Uint16Array(1)),
  ];
  const errors: unknown[] = [];
  const run = executeScenario(sim(), async () => {
    await Promise.resolve();
    for (const read of calls) {
      try {
        read();
      } catch (e) {
        errors.push(e);
      }
    }
    // The production adapter never consumes simulated entropy.
    real.random();
    real.uuid();
    throw new Error("stop");
  });
  // The host can request an ID while the simulation is suspended.
  const hostID = randomUUID();
  await expect(run).rejects.toThrow("stop");
  expect(hostID).toHaveLength(36);
  expect(errors).toHaveLength(calls.length);
  for (const error of errors) expect(error).toBeInstanceOf(StrictModeViolation);
  expect(randomUUID).toBe(original);
  for (const read of calls) expect(read).not.toThrow();
});

it("observes nesting and uses the same seeded stream for bytes and IDs", () => {
  const a = sim(),
    b = sim();
  const outer = installGuards(a.nodes[0]!.env, "route");
  try {
    expect(randomUUID()).toBe(b.rng.uuid());
    const inner = installGuards(b.nodes[0]!.env, "throw");
    try {
      expect(() => randomUUID()).toThrow(StrictModeViolation);
    } finally {
      inner.restore();
    }
    expect(webcrypto.randomUUID()).toBe(b.rng.uuid());
    const view = new Uint16Array(4);
    expect(randomFillSync(view, 1, 2)).toBe(view);
    const expected = Array.from({ length: 4 }, () => Math.floor(b.rng.nextFloat() * 256));
    expect([...new Uint8Array(view.buffer)]).toEqual([0, 0, ...expected, 0, 0]);
    expect(() => getRandomValues(new Float32Array(1))).toThrow();
    expect(() => getRandomValues(new Uint8Array(65_537))).toThrow();
    expect(() => randomBytes(8, () => {})).toThrow(StrictModeViolation);
    expect(() => randomInt(2)).toThrow(StrictModeViolation);
  } finally {
    outer.restore();
  }
});

it("reproduces an archived request ID, bytes and typed array in a timer", async () => {
  vi.stubEnv("CHRONOS_STRICT", "route");
  const capsule = parseCapsule(
    readFileSync(new URL("./fixtures/guarded-randomness.json", import.meta.url), "utf8"),
  );
  for (let i = 0; i < 2; i++) {
    const result = await replayCapsule(capsule, (s) => {
      s.nodes[0]!.env.setTimeout(() => {
        const id = randomUUID();
        const bytes = randomBytes(4).toString("hex");
        const array = getRandomValues(new Uint8Array(3));
        throw new InvariantViolated("request", [id, bytes, ...array].join("/"));
      }, 2);
    });
    expect(result.trace).toEqual(capsule.trace);
    expect(result.reproduced).toBe(true);
  }
});
