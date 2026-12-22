import type { Simulator } from "@sx4im/chronos-core";

/**
 * End a finite workload and model a stable network for one repair round.
 * These examples use SimNetwork, whose getConfig() exposes its active settings.
 * The original failure rates belong in the replay capsule, even on failure.
 */
export async function recoverAndSync(sim: Simulator, broadcast: () => void): Promise<void> {
  if (!(await sim.settle()).completed) throw new Error("Workload exceeded its step budget");

  const original = sim.configSnapshot();
  const link = sim.net.getConfig?.();
  try {
    Object.assign(sim.chaosConfig, { crashProb: 0, restartProb: 0, partitionProb: 0 });
    if (link) Object.assign(link, { dropProb: 0, dupProb: 0 });
    sim.heal();
    for (const id of sim.getWorld().crashedNodes) sim.restart(id);

    broadcast();
    if (!(await sim.settle()).completed) throw new Error("Recovery exceeded its step budget");
  } finally {
    Object.assign(sim.chaosConfig, original.chaos);
    if (link) Object.assign(link, original.network);
  }
}
