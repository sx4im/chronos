// Run inside the temporary npm consumer, with Node's native ESM loader.
import assert from "node:assert/strict";
import { randomUUID, randomBytes, getRandomValues } from "node:crypto";
import { Simulator, simNetwork, TraceLogger } from "@sx4im/chronos";
import * as core from "@sx4im/chronos/core";
import * as net from "@sx4im/chronos/net";
import * as trace from "@sx4im/chronos/trace";
import { RealEnv } from "@sx4im/chronos/real";
import { buildSimulator, executeScenario } from "@sx4im/chronos/engine";

assert.equal(core.Simulator, Simulator);
assert.equal(net.simNetwork, simNetwork);
assert.equal(trace.TraceLogger, TraceLogger);
assert.equal(typeof RealEnv, "function");

const create = (seed) => buildSimulator({ seeds: 1, nodes: 1 }, seed);
assert(create(0n) instanceof Simulator);
const native = randomUUID;
async function sample(seed) {
  const draws = [];
  await executeScenario(create(seed), async () => {
    await Promise.resolve();
    draws.push(randomUUID(), randomBytes(4).toString("hex"), ...getRandomValues(new Uint8Array(4)));
  });
  assert.equal(randomUUID, native);
  return draws;
}
const first = await sample(42n);
assert.deepEqual(await sample(42n), first);
assert.notDeepEqual(await sample(43n), first);
process.env.CHRONOS_STRICT = "throw";
await assert.rejects(sample(42n), core.StrictModeViolation);
assert.equal(randomUUID, native);
