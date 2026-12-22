import { defineConfig } from "tsup";

const api = {
  index: "src/index.ts",
  core: "../core/src/index.ts",
  net: "../net/src/index.ts",
  vitest: "../vitest/src/index.ts",
  engine: "../vitest/src/engine.ts",
  real: "../core/src/real.ts",
  trace: "../core/src/trace.ts",
};

export default defineConfig({
  entry: { ...api, cli: "../cli/src/index.ts" },
  tsconfig: "../../tsconfig.json",
  format: ["esm"],
  target: "es2022",
  platform: "node",
  clean: true,
  // All entry points share the simulator, strict guards and active-test scope.
  splitting: true,
  noExternal: [/^@sx4im\/chronos-/],
  external: ["vitest", "@modelcontextprotocol/server", "zod"],
  dts: { entry: api, resolve: [/^@sx4im\/chronos-/] },
});
