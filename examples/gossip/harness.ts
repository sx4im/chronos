import type { NetworkContext, NetworkFactory, Simulator } from "@sx4im/chronos-core";
import { SimNetwork } from "@sx4im/chronos-net";
import type { SimTestBody } from "@sx4im/chronos-vitest";
import { expectInvariant } from "@sx4im/chronos-vitest";
import { recoverAndSync } from "../recovery.js";
import { GossipNode } from "./gossip.js";

export const GOSSIP_MAX_STEPS = 2_000;

export const gossipNetFactory: NetworkFactory = (ctx: NetworkContext) =>
  new SimNetwork({
    ...ctx,
    config: {
      minLatency: 1,
      maxLatency: 15,
      dropProb: 0.05,
      dupProb: 0.03,
    },
  });

export const gossipChaos = {
  partitionProb: 0.03,
  crashProb: 0.03,
  restartProb: 0.1,
  maxPartitionMs: 150,
  maxCrashFraction: 0.34,
} as const;

export const gossipSafetyBody: SimTestBody = async (sim: Simulator) => {
  const nodeIds = sim.nodes.map((n) => n.id);
  const peers = sim.nodes.map((node) => new GossipNode(node.env, nodeIds, 2, 20));
  const writes = new Map<string, { value: string; version: number; origin: string }>();
  for (const [i, peer] of peers.entries()) {
    peer.start(8);
    const origin = peer.env.nodeId;
    const key = `key-${origin}`;
    // Old packets may arrive after a newer local write. Exercise both versions.
    for (const version of [1, 2]) {
      peer.env.setTimeout(
        () => {
          const value = `val-${origin}-${version}`;
          peer.set(key, value);
          writes.set(key, { value, version, origin });
        },
        i * 5 + (version - 1) * 30,
      );
    }
  }

  const versions = peers.map(() => new Map<string, number>());
  expectInvariant("gossip monotonicity: versions never regress", (_world) => {
    for (const [i, peer] of peers.entries()) {
      const previous = versions[i]!;
      for (const [key, version] of previous) {
        const current = peer.store.get(key)?.version;
        if (current === undefined || current < version) {
          throw new Error(`${peer.env.nodeId} lost version ${version} of ${key}`);
        }
      }
      for (const [key, entry] of peer.store) previous.set(key, entry.version);
    }
  });

  await recoverAndSync(sim, () => {
    for (const peer of peers) peer.syncAll();
  });

  expectInvariant(
    "gossip consistency: every peer has the latest version of each written key",
    () => {
      for (const peer of peers) {
        for (const [key, latest] of writes) {
          const item = peer.store.get(key);
          if (
            item?.value !== latest.value ||
            item.version !== latest.version ||
            item.origin !== latest.origin
          ) {
            throw new Error(
              `${peer.env.nodeId} did not converge on ${key} version ${latest.version}`,
            );
          }
        }
      }
    },
  );
};
