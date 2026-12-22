// At seed 19 a partition blocks the first copy. Its duplicate reaches the
// receiver after the link recovers. Run with the matching Chronos release.
import { simNetwork } from "@sx4im/chronos";

export const nodes = ["a", "b"];
export const netFactory = simNetwork;
export const network = {
  minLatency: 0,
  maxLatency: 9,
  dupProb: 1,
  burstDrop: { p: 0.5, r: 0.5 },
  corruptProb: 1,
};

export function body(sim) {
  const sender = sim.nodes[0].env;
  const receiver = sim.nodes[1].env;
  const accepted = [];
  receiver.net.onReceive((_from, value) => {
    // Bug: a malformed value can reach the application.
    accepted.push(value);
  });
  sim.addInvariant({
    name: "only numbers accepted",
    kind: "safety",
    check: () => accepted.every(Number.isFinite),
  });
  sender.net.send("b", 10);
  sender.setTimeout(() => sim.partition([["a"], ["b"]], 3), 1);
  sender.setTimeout(() => sender.net.send("b", 20), 5);
}
