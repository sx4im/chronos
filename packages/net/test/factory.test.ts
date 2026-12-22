import { describe, expect, it } from "vitest";
import { Simulator } from "@sx4im/chronos-core";
import { simNetwork } from "@sx4im/chronos-net";

describe("simNetwork factory", () => {
  it("applies network.dropProb and preserves the effective config for replay", async () => {
    const sim = new Simulator({
      seed: 8,
      nodes: ["a", "b"],
      netFactory: simNetwork,
      network: { dropProb: 1 },
    });
    sim.nodes[1]!.env.net.onReceive(() => {
      throw new Error("unexpected delivery");
    });
    sim.nodes[0]!.env.net.send("b", "hello");
    const { trace } = await sim.run();
    expect(trace.config).toMatchObject({ network: { dropProb: 1 } });
    expect(trace.events).toEqual([
      expect.objectContaining({ kind: "send", summary: 'dropped "hello"' }),
    ]);
    expect(sim.clock.now()).toBe(0);
  });

  it("duplicates the original snapshot, with no shared references to either delivery", async () => {
    const sim = new Simulator({
      seed: 8,
      nodes: ["a", "b"],
      netFactory: simNetwork,
      network: { minLatency: 7, maxLatency: 7, dupProb: 1 },
    });
    const message = { data: { value: 1 } };
    const seen: number[] = [];
    sim.nodes[1]!.env.net.onReceive((_from, payload) => {
      const copy = payload as typeof message;
      seen.push(copy.data.value);
      copy.data.value++;
    });
    sim.nodes[0]!.env.net.send("b", message);
    message.data.value = 9;
    await sim.run();
    expect(seen).toEqual([1, 1]);
    expect(message.data.value).toBe(9);
    expect(sim.clock.now()).toBe(7);
  });

  it.each([1, 2])("propagates rejection from delivery %i, including duplicates", async (target) => {
    const sim = new Simulator({
      seed: 12,
      nodes: ["a", "b"],
      netFactory: simNetwork,
      network: { minLatency: 1, maxLatency: 1, dupProb: 1 },
    });
    let calls = 0;
    const receiver = sim.nodes[1]!.env;
    receiver.net.onReceive(async () => {
      if (++calls !== target) return;
      await receiver.sleep(4);
      throw new Error("packet failed");
    });
    sim.nodes[0]!.env.net.send("b", "hello");
    await expect(sim.run()).rejects.toMatchObject({
      message: "packet failed",
      chronosStep: { nodeId: "b", time: 1, observedAt: 5, seq: target - 1 },
    });
    expect(calls).toBe(2);
  });
});
