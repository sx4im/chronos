// Failure capsule I/O (§3.18). Capsules are shared, untrusted JSON inputs:
// validate size, keys, and schema before any field reaches the Simulator or renderers.

import { mkdir, writeFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CHRONOS_VERSION } from "@sx4im/chronos-core";
import type { Simulator, NetworkConfig, ChaosConfig, Trace, TraceEvent } from "@sx4im/chronos-core";
import type { FailureCapsule } from "./types.js";
import { InvalidCapsule, readCapsuleFile } from "./capsuleFile.js";
import { DECIMAL_SEED } from "./seeds.js";

export { InvalidCapsule };

export interface CapsuleWriteResult {
  path: string;
}

function fail(message: string): never {
  throw new InvalidCapsule(message);
}
const isFiniteNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isFiniteInt = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x);
const isBoundedString = (x: unknown, max: number): x is string =>
  typeof x === "string" && x.length <= max;
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

const MAX_NODES = 256;
const MAX_NODE_ID = 64;
const MAX_NAME = 256;
const MAX_DETAIL = 4096;
const MAX_VERSION = 64;
const MAX_STEPS = 10_000_000;
const MAX_EVENTS = 2_000_000;
const MAX_SUMMARY = 4096;
const MAX_PARTITION_MS = 7 * 24 * 60 * 60 * 1000; // One virtual week.

function inUnitInterval(x: unknown, label: string): void {
  if (!isFiniteNum(x) || x < 0 || x > 1) {
    fail(`\`config.${label}\` must be a finite number in [0, 1]`);
  }
}

function validateNetwork(n: unknown): asserts n is NetworkConfig {
  if (!isRecord(n)) fail("`config.network` is not an object");
  if (!isFiniteNum(n.minLatency) || n.minLatency < 0) fail("`config.network.minLatency` must be finite and >= 0");
  if (!isFiniteNum(n.maxLatency) || n.maxLatency < n.minLatency) fail("`config.network.maxLatency` must be finite and >= minLatency");
  inUnitInterval(n.dropProb, "network.dropProb");
  inUnitInterval(n.dupProb, "network.dupProb");
  if (n.corruptProb !== undefined) inUnitInterval(n.corruptProb, "network.corruptProb");
  const burst = n.burstDrop;
  if (burst === undefined) return;
  if (!isRecord(burst)) fail("`config.network.burstDrop` is not an object");
  inUnitInterval(burst.p, "network.burstDrop.p");
  inUnitInterval(burst.r, "network.burstDrop.r");
  if (burst.lossProbBad !== undefined) inUnitInterval(burst.lossProbBad, "network.burstDrop.lossProbBad");
}

function validateChaos(c: unknown): asserts c is Required<ChaosConfig> {
  if (!isRecord(c)) fail("`config.chaos` is not an object");
  inUnitInterval(c.partitionProb, "chaos.partitionProb");
  inUnitInterval(c.crashProb, "chaos.crashProb");
  inUnitInterval(c.restartProb, "chaos.restartProb");
  if (!isFiniteNum(c.maxPartitionMs) || c.maxPartitionMs < 0 || c.maxPartitionMs > MAX_PARTITION_MS) {
    fail(`\`config.chaos.maxPartitionMs\` must be in [0, ${MAX_PARTITION_MS}]`);
  }
  inUnitInterval(c.maxCrashFraction, "chaos.maxCrashFraction");
}

export function validateConfig(config: unknown): asserts config is FailureCapsule["config"] {
  if (!isRecord(config)) fail("`config` is not an object");
  validateNetwork(config.network);
  validateChaos(config.chaos);
}

function validateEvent(e: unknown, i: number): asserts e is TraceEvent {
  const at = `\`trace.events[${i}]\``;
  if (!isRecord(e)) fail(`${at} is not an object`);
  if (!isFiniteNum(e.t) || e.t < 0) fail(`${at}.t must be a finite number >= 0`);
  if (!isFiniteInt(e.seq) || e.seq < 0 || !Number.isSafeInteger(e.seq)) {
    fail(`${at}.seq must be an integer in the nonnegative safe range`);
  }

  switch (e.kind) {
    case "timer":
    case "wake":
    case "crash":
    case "restart":
      if (e.kind === "timer" && e.nodeId === undefined) return;
      if (!isBoundedString(e.nodeId, MAX_NODE_ID)) {
        fail(`${at}.nodeId must be a string (max ${MAX_NODE_ID} chars) for kind "${e.kind}"`);
      }
      return;
    case "send":
    case "deliver":
      if (e.corrupted !== undefined && e.corrupted !== true) fail(`${at}.corrupted must be true when present`);
      if (!isBoundedString(e.from, MAX_NODE_ID) || !isBoundedString(e.to, MAX_NODE_ID)) {
        fail(`${at}.from/.to must be strings (max ${MAX_NODE_ID} chars) for kind "${e.kind}"`);
      }
      if (!isBoundedString(e.summary, MAX_SUMMARY)) {
        fail(`${at}.summary must be a string (max ${MAX_SUMMARY} chars) for kind "${e.kind}"`);
      }
      return;
    case "partition": {
      if (!Array.isArray(e.groups) || e.groups.length > MAX_NODES) {
        fail(`${at}.groups must be an array of at most ${MAX_NODES} groups`);
      }
      for (const g of e.groups as unknown[]) {
        if (!Array.isArray(g) || g.length > MAX_NODES) {
          fail(`${at}.groups entries must be arrays of at most ${MAX_NODES} node ids`);
        }
        for (const n of g as unknown[]) {
          if (!isBoundedString(n, MAX_NODE_ID)) {
            fail(`${at}.groups node ids must be strings (max ${MAX_NODE_ID} chars)`);
          }
        }
      }
      if (!isFiniteNum(e.healAt)) fail(`${at}.healAt must be a finite number`);
      return;
    }
    case "invariant-violation":
      if (!isBoundedString(e.name, MAX_NAME)) fail(`${at}.name must be a string (max ${MAX_NAME} chars)`);
      if (!isBoundedString(e.detail, MAX_DETAIL)) {
        fail(`${at}.detail must be a string (max ${MAX_DETAIL} chars)`);
      }
      return;
    default:
      fail(`${at}.kind is not a known trace event kind`);
  }
}

function validateNodeIds(ids: unknown, label: string): asserts ids is string[] {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_NODES) {
    fail(`\`${label}\` must be an array of 1..${MAX_NODES} strings`);
  }
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i++) {
    const id: unknown = ids[i];
    if (!isBoundedString(id, MAX_NODE_ID) || !id.length) {
      fail(`\`${label}[${i}]\` must be a non-empty string (max ${MAX_NODE_ID} chars)`);
    }
    if (seen.has(id)) fail(`\`${label}[${i}]\` duplicates another node ID`);
    seen.add(id);
  }
}

function validateSteps(maxSteps: unknown): asserts maxSteps is number {
  if (!isFiniteInt(maxSteps) || maxSteps < 1 || maxSteps > MAX_STEPS) {
    fail(`\`maxSteps\` must be an integer in [1, ${MAX_STEPS}]`);
  }
}

/** Validate counts before the Simulator allocates nodes. Engine-created
 * failures must fit the same bounds as the capsules we can replay. */
export function validateScenario(nodes: number | string[], maxSteps?: number): void {
  if (typeof nodes !== "number") validateNodeIds(nodes, "nodes");
  else if (!Number.isInteger(nodes) || nodes < 1 || nodes > MAX_NODES) {
    fail(`\`nodes\` must be an integer in [1, ${MAX_NODES}]`);
  }
  if (maxSteps !== undefined) validateSteps(maxSteps);
}

function validateTrace(t: unknown): void {
  if (!isRecord(t)) fail("`trace` is not an object");
  if (typeof t.seed !== "string" || !DECIMAL_SEED.test(t.seed)) {
    fail("`trace.seed` must be a decimal integer string");
  }
  validateNodeIds(t.nodes, "trace.nodes");
  if (t.result !== "ok" && t.result !== "violation" && t.result !== "timeout") {
    fail('`trace.result` must be "ok", "violation", or "timeout"');
  }
  if (!Array.isArray(t.events) || t.events.length > MAX_EVENTS) {
    fail(`\`trace.events\` must be an array (max ${MAX_EVENTS} entries)`);
  }
  let previous: TraceEvent | undefined;
  for (let i = 0; i < t.events.length; i++) {
    const event: unknown = t.events[i];
    validateEvent(event, i);
    if (previous && event.seq <= previous.seq) fail(`trace.events[${i}].seq must increase`);
    if (previous && event.t < previous.t) fail(`trace.events[${i}].t cannot go backwards`);
    previous = event;
  }
}

export function validateCapsule(obj: unknown): FailureCapsule {
  if (!isRecord(obj)) fail("capsule root is not a JSON object");
  const seed = obj.seed;
  if (typeof seed !== "string" || !DECIMAL_SEED.test(seed)) {
    fail("`seed` must be a decimal integer string");
  }
  const nodes = obj.nodes;
  validateNodeIds(nodes, "nodes");
  const maxSteps = obj.maxSteps;
  validateSteps(maxSteps);
  validateConfig(obj.config);

  if (!isRecord(obj.invariant)) fail("`invariant` is not an object");
  if (!isBoundedString(obj.invariant.name, MAX_NAME)) {
    fail(`\`invariant.name\` must be a string (max ${MAX_NAME} chars)`);
  }
  if (!isBoundedString(obj.invariant.detail, MAX_DETAIL)) {
    fail(`\`invariant.detail\` must be a string (max ${MAX_DETAIL} chars)`);
  }

  validateTrace(obj.trace);

  if (obj.chronosVersion !== undefined && !isBoundedString(obj.chronosVersion, MAX_VERSION)) {
    fail(`\`chronosVersion\` must be a string of at most ${MAX_VERSION} characters`);
  }
  return {
    chronosVersion: typeof obj.chronosVersion === "string" ? obj.chronosVersion : "",
    seed,
    nodes,
    config: obj.config,
    maxSteps,
    invariant: obj.invariant as { name: string; detail: string },
    trace: obj.trace as Trace,
  };
}

/** Build the in-memory capsule object from a violating Simulator. */
export function buildCapsule(
  seed: bigint,
  sim: Simulator,
  violation: { name: string; detail: string },
): FailureCapsule {
  const config = sim.configSnapshot();
  const nodes = sim.nodes.map((n) => n.id);
  return {
    chronosVersion: CHRONOS_VERSION,
    seed: String(seed),
    nodes,
    config,
    maxSteps: sim.maxSteps,
    invariant: violation,
    trace: sim.trace.toTrace(String(seed), config, nodes, "violation"),
  };
}

/** Write a capsule atomically via an exclusive (`wx`, 0600) same-directory temp file + rename. */
export async function writeCapsuleTo(path: string, capsule: FailureCapsule): Promise<void> {
  validateCapsule(capsule);
  const json = JSON.stringify(capsule, reviveSafely, 2);
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const tmp = `${path}.${process.pid}.${nextTmpSuffix()}.tmp`;
  await writeFile(tmp, json, { encoding: "utf8", flag: "wx", mode: 0o600 });
  try {
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

let tmpCounter = 0;
function nextTmpSuffix(): string {
  tmpCounter = (tmpCounter + 1) >>> 0;
  return tmpCounter.toString(36);
}

export async function writeCapsule(
  dir: string,
  seed: bigint,
  sim: Simulator,
  violation: { name: string; detail: string },
): Promise<string> {
  const path = join(dir, "failures", `${seed}.json`);
  await writeCapsuleTo(path, buildCapsule(seed, sim, violation));
  // Only this API owns a generated failures directory. Arbitrary capsule
  // destinations (including shrunk fixtures) may be part of a source tree.
  await writeFile(join(dir, ".gitignore"), "/failures/\n", { flag: "wx" }).catch(() => {});
  return path;
}

export async function readCapsule(path: string): Promise<FailureCapsule> {
  return parseCapsule(await readCapsuleFile(path));
}

/** Parse text that a caller has already read within its own byte budget. */
export function parseCapsule(data: string): FailureCapsule {
  let obj: unknown;
  try {
    obj = JSON.parse(data, reviveSafely);
  } catch (e) {
    if (e instanceof InvalidCapsule) throw e;
    throw new InvalidCapsule("capsule is not valid JSON");
  }
  return validateCapsule(obj);
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function reviveSafely(this: unknown, key: string, value: unknown): unknown {
  if (FORBIDDEN_KEYS.has(key)) {
    throw new InvalidCapsule(`capsule contains a forbidden \`${key}\` key`);
  }
  return value;
}
