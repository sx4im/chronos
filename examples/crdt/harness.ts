import type { NetworkContext, NetworkFactory, Simulator } from "@sx4im/chronos-core";
import { SimNetwork } from "@sx4im/chronos-net";
import type { SimTestBody } from "@sx4im/chronos-vitest";
import { expectInvariant } from "@sx4im/chronos-vitest";
import { recoverAndSync } from "../recovery.js";
import { LwwRegister, type RegisterState } from "./crdt.js";

export const CRDT_MAX_STEPS = 10_000;

export const crdtNetFactory: NetworkFactory = (ctx: NetworkContext) =>
  new SimNetwork({
    ...ctx,
    config: {
      minLatency: 1,
      maxLatency: 15,
      dropProb: 0.05,
      dupProb: 0.05,
    },
  });

export const crdtChaos = {
  partitionProb: 0.03,
  crashProb: 0.03,
  restartProb: 0.1,
  maxPartitionMs: 150,
  maxCrashFraction: 0.34,
} as const;

export const crdtSafetyBody: SimTestBody = async (sim: Simulator) => {
  const nodeIds = sim.nodes.map((n) => n.id);
  const registers = sim.nodes.map((node) => new LwwRegister(node.env, "initial", nodeIds));
  const writes: RegisterState<string>[] = registers.map((register) => register.state);

  for (const [i, register] of registers.entries()) {
    register.env.setTimeout(() => {
      register.write(`val-from-${register.env.nodeId}-${i}`);
      // A crash can cancel a pending write. Only actual writes enter the oracle.
      writes.push(register.state);
    }, i * 10);
  }

  await recoverAndSync(sim, () => {
    for (const register of registers) register.broadcast();
  });

  expectInvariant("strong eventual consistency (all recovered nodes agree on state)", () => {
    const first = registers[0]?.state;
    return registers.every(
      ({ state }) =>
        state.value === first?.value &&
        state.timestamp === first.timestamp &&
        state.writerId === first.writerId,
    );
  });

  // Check the history of actual writes independently of the final replicas.
  expectInvariant("LWW rule: final value matches highest timestamp writer", () => {
    const winner = writes.reduce((best, entry) =>
      entry.timestamp > best.timestamp ||
      (entry.timestamp === best.timestamp && entry.writerId > best.writerId)
        ? entry
        : best,
    );
    for (const { env, state } of registers) {
      if (
        state.value !== winner.value ||
        state.timestamp !== winner.timestamp ||
        state.writerId !== winner.writerId
      ) {
        throw new Error(
          `Node ${env.nodeId} has "${state.value}" but the winning write was "${winner.value}"`,
        );
      }
    }
  });
};
