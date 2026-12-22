import { describe, expect, it } from "vitest";
import { Simulator, StrictModeViolation, installGuards } from "../src/index.js";

function envAt(time: number) {
  const sim = new Simulator({ seed: 1, nodes: 1 });
  sim.clock.advanceTo(time);
  return sim.nodes[0]!.env;
}

describe("strict guard lifetimes", () => {
  it("restores every route after a nested throw scope, including inherited descriptors", () => {
    const nativeNow = performance.now;
    const nativeDescriptor = Object.getOwnPropertyDescriptor(performance, "now");
    const outer = installGuards(envAt(1234));
    try {
      const routed = performance.now;
      const inner = installGuards(envAt(9000), "throw");
      try {
        for (const read of [
          () => Date.now(),
          () => new Date(),
          () => Math.random(),
          () => performance.now(),
          () => process.hrtime(),
          () => process.hrtime.bigint(),
          () => setImmediate(() => {}),
        ])
          expect(read).toThrow(StrictModeViolation);
      } finally {
        inner.restore();
      }
      expect(performance.now).toBe(routed);
      expect(performance.now()).toBe(1234);
      expect(Date.now()).toBe(1234);
      expect(new Date().valueOf()).toBe(1234);
      expect(Math.random()).toBe(envAt(1234).random());
      expect(process.hrtime()).toEqual([1, 234000000]);
      expect(process.hrtime.bigint()).toBe(1234000000n);
    } finally {
      outer.restore();
    }
    expect(performance.now).toBe(nativeNow);
    expect(Object.getOwnPropertyDescriptor(performance, "now")).toEqual(nativeDescriptor);
  });

  it("never resurrects an outer scope released before its children", () => {
    const native = [Date, Math.random, performance.now, process.hrtime, setTimeout, setImmediate];
    const outer = installGuards(envAt(11));
    const middle = installGuards(envAt(22), "throw");
    const inner = installGuards(envAt(33));
    try {
      outer.restore();
      expect(Date.now()).toBe(33);
      inner.restore();
      expect(() => Date.now()).toThrow(StrictModeViolation);
    } finally {
      inner.restore();
      middle.restore();
      outer.restore();
    }
    expect([Date, Math.random, performance.now, process.hrtime, setTimeout, setImmediate]).toEqual(
      native,
    );
  });

  it("rolls back only the failed installation if a nested patch is refused", () => {
    const outer = installGuards(envAt(7));
    const original = Object.getOwnPropertyDescriptor(globalThis, "setInterval")!;
    const routed = [Date, performance.now, process.hrtime, setTimeout, setImmediate];
    try {
      Object.defineProperty(globalThis, "setInterval", { ...original, writable: false });
      expect(() => installGuards(envAt(9), "throw")).toThrow(/setInterval/);
      expect([Date, performance.now, process.hrtime, setTimeout, setImmediate]).toEqual(routed);
      expect(Date.now()).toBe(7);
    } finally {
      Object.defineProperty(globalThis, "setInterval", original);
      outer.restore();
    }
  });

  it("routes, orders and cancels immediates without intercepting the scheduler barrier", async () => {
    const sim = new Simulator({ seed: 5, nodes: 1 });
    const env = sim.nodes[0]!.env;
    const calls: string[] = [];
    const native = setImmediate;
    // A real handle created before installation must remain clearable.
    const real = native(() => calls.push("real"));
    const guards = installGuards(env);
    try {
      clearImmediate(real);
      setTimeout(() => calls.push("timeout"), 0);
      setImmediate((s) => calls.push(s), "immediate");
      clearImmediate(setImmediate(() => calls.push("canceled")));
      expect(() => setImmediate("invalid" as never)).toThrow(TypeError);
      expect(calls).toEqual([]);
      expect(await sim.settle()).toEqual({ completed: true, steps: 2 });
      expect(calls).toEqual(["timeout", "immediate"]);
      expect(env.now()).toBe(0);
    } finally {
      guards.restore();
    }
    expect(setImmediate).toBe(native);
  });
});
