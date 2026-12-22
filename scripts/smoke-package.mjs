// Exercise exactly what an npm consumer gets, away from workspace aliases.
// Run after pnpm build, optionally passing the final tarball as the first argument.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  accessSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const root = join(repo, "packages/chronos");
// Vite resolves real module paths. Keep cwd and the test runner on the same
// spelling even when %TEMP% is a Windows short name or /var is an alias.
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "chronos-consumer-")));
const pkg = join(dir, "node_modules/@sx4im/chronos");
const node = process.execPath;
const env = { ...process.env, NO_COLOR: "1" };
for (const key of Object.keys(env)) {
  if (
    key.startsWith("CHRONOS_") ||
    key === "NODE_PATH" ||
    key === "FORCE_COLOR"
  )
    delete env[key];
}
const read = (path) => readFileSync(path, "utf8");
const local = (name) => join(dir, name);
const save = (name, text) => writeFileSync(local(name), text);
const fixture = (name) => join(repo, "docs-site/public", name);
const manifest = JSON.parse(read(join(root, "package.json")));
const cliPath = join(pkg, "dist/cli.js");
const windows = process.platform === "win32";

function run(command, args, expected = 0, cwd = dir) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    expected,
    [command, ...args, result.stdout, result.stderr].join("\n"),
  );
  return expected === 0 ? result.stdout : result.stdout + result.stderr;
}
const cli = (args, status = 0) => run(node, [cliPath, ...args], status);
const npm = (...specs) =>
  run(windows ? node : "npm", [
    ...(windows
      ? [join(dirname(node), "node_modules/npm/bin/npm-cli.js")]
      : []),
    "install",
    "--prefix",
    dir,
    "--ignore-scripts",
    "--no-fund",
    "--no-audit",
    ...specs,
  ]);

function pack() {
  const args = ["pack", "--pack-destination", dir];
  if (windows) {
    assert(env.npm_execpath, "Start this check using pnpm test:package");
    run(node, [env.npm_execpath, ...args], 0, root);
  } else run("pnpm", args, 0, root);
  return local(`sx4im-chronos-${manifest.version}.tgz`);
}

function snippets(name, language = "ts") {
  const source = read(join(repo, name));
  return [...source.matchAll(/^`{3}(\w+)\r?\n([\s\S]*?)^`{3}/gm)]
    .filter(([, lang]) => lang === language)
    .map(([, , body]) => body);
}

async function checkMcp() {
  const child = spawn(node, [cliPath, "mcp"], {
    cwd: dir,
    env,
    timeout: 15_000,
  });
  const output = createInterface({ input: child.stdout });
  const lines = output[Symbol.asyncIterator]();
  const send = (request) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...request }) + "\n");
  const receive = async (id) => {
    const line = await lines.next();
    assert(!line.done, "MCP closed without replying");
    const reply = JSON.parse(line.value);
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined);
    return reply.result;
  };
  try {
    send({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        clientInfo: { name: "chronos-smoke", version: "1" },
        capabilities: {},
      },
    });
    assert.equal((await receive(1)).serverInfo.version, manifest.version);
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/list" });
    const { tools } = await receive(2);
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      "chronos_diff",
      "chronos_events",
      "chronos_list_capsules",
      "chronos_stats",
    ]);
    assert(tools.every((tool) => tool.annotations.readOnlyHint));
    send({
      id: 3,
      method: "tools/call",
      params: { name: "chronos_stats", arguments: { id: "demo" } },
    });
    assert.equal((await receive(3)).structuredContent.seed, "42");
  } finally {
    output.close();
    child.stdin.end();
    child.kill();
  }
}

async function checkStandalone() {
  const installed = JSON.parse(read(join(pkg, "package.json")));
  assert.equal(installed.version, manifest.version);
  assert.deepEqual(installed.bin, manifest.bin);
  assert.deepEqual(installed.dependencies, manifest.dependencies);
  assert.equal(installed.devDependencies, undefined);
  assert.equal(installed.scripts, undefined);
  assert(!existsSync(local("node_modules/vitest")), "Vitest must be optional");
  assert.deepEqual(
    JSON.parse(read(join(repo, "packages/core/package.json"))).dependencies ??
      {},
    {},
  );
  for (const name of ["core", "net", "cli", "vitest", "inspector"]) {
    assert.equal(
      JSON.parse(read(join(repo, "packages", name, "package.json"))).private,
      true,
    );
    assert(!existsSync(`${pkg}-${name}`), "Split package installed");
  }
  for (const file of [
    "README.md",
    "dist/inspector/index.html",
    "dist/inspector/THIRD-PARTY-LICENSES.txt",
    "dist/skills/chronos/agents/openai.yaml",
  ]) {
    accessSync(join(pkg, file));
  }
  assert.equal(read(join(pkg, "LICENSE")), read(join(repo, "LICENSE")));
  assert.equal(
    read(join(pkg, "dist/skills/chronos/SKILL.md")),
    read(join(repo, "skills/chronos/SKILL.md")),
  );
  const bin = local("node_modules/.bin/chronos");
  accessSync(windows ? bin + ".cmd" : bin);
  const version = windows ? cli(["--version"]) : run(bin, ["--version"]);
  assert.equal(version.trim(), "CHRONOS v" + manifest.version);
  assert.equal(cli(["sweep", "--help"]), cli(["--help"]));
  for (const name of ["retry.mjs", "retry-42.json"])
    copyFileSync(fixture(name), local(name));
  assert.match(cli(["doctor", "retry.mjs"]), /HEALTHY/);
  assert.match(cli(["demo"]), /Replay matched all 8 events/);
  const replay = JSON.parse(
    cli(["replay", "retry-42.json", "retry.mjs", "--json"]),
  );
  assert(replay.attempted && replay.reproduced && replay.replay.events === 8);
  assert(!JSON.parse(cli(["replay", "retry-42.json", "--json"])).attempted);
  const sweep = JSON.parse(
    cli(["sweep", "retry.mjs", "5", "--fail-on-violation", "--json"], 1),
  );
  assert.deepEqual(sweep.violating, ["0", "1", "2", "3", "4"]);
  save("orders.mjs", snippets("skills/chronos/SKILL.md", "js")[0]);
  cli(["sweep", "orders.mjs", "1"]);
  assert(
    JSON.parse(
      cli(["replay", ".chronos/failures/0.json", "orders.mjs", "--json"]),
    ).reproduced,
  );
  save(
    "modules.mjs",
    `
    import assert from "node:assert/strict";
    import { Simulator, simNetwork, TraceLogger } from "@sx4im/chronos";
    import * as core from "@sx4im/chronos/core";
    import * as net from "@sx4im/chronos/net";
    import * as trace from "@sx4im/chronos/trace";
    import { RealEnv } from "@sx4im/chronos/real";
    import { buildSimulator } from "@sx4im/chronos/engine";
    assert.equal(core.Simulator, Simulator);
    assert.equal(net.simNetwork, simNetwork);
    assert.equal(trace.TraceLogger, TraceLogger);
    assert.equal(typeof RealEnv, "function");
    assert(buildSimulator({ seeds: 1, nodes: 1 }, 0n) instanceof Simulator);
  `,
  );
  run(node, ["modules.mjs"]);
  await checkMcp();
  console.log(
    "Standalone ESM, Inspector, CLI replay and MCP passed without Vitest.",
  );
}

function checkExamples() {
  npm("typescript@5.9.3", "@types/node@22", "vitest@4.1.12");
  const [broken, fix] = snippets("docs-site/guide/quickstart.md");
  const fixed = broken.replace(
    /store\.net\.onReceive\([\s\S]*?\n  \}\);/,
    fix.trim(),
  );
  assert.notEqual(
    fixed,
    broken,
    "Quickstart failure and fix must be tested separately",
  );
  const [service, test, transport] = snippets("docs-site/guide/di.md");
  for (const [filename, source] of Object.entries({
    "submit.ts": service,
    "submit.test.ts": test,
    "transport.ts": transport,
    "retry.test.ts": broken,
    "orders.test.ts": snippets("README.md")[0],
    "delivery.test.ts": snippets("packages/chronos/README.md")[0],
    "skill.test.ts": snippets("skills/chronos/SKILL.md")[0],
    "network.ts": snippets("docs-site/concepts/network.md")[0],
    "api.ts": snippets("docs-site/api/index.md")[0],
  }))
    save(filename, source);
  save(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        strict: true,
        types: [],
        noUncheckedSideEffectImports: true,
        noUncheckedIndexedAccess: true,
        noEmit: true,
        target: "ES2022",
        module: "NodeNext",
      },
    }),
  );
  const tsc = () => run(node, ["node_modules/typescript/bin/tsc"]);
  const vitest = (args = [], exit = 0) =>
    run(node, ["node_modules/vitest/vitest.mjs", "run", ...args], exit);
  env.CHRONOS_STRICT = "throw";
  tsc();
  const failure = vitest(["retry.test.ts"], 1);
  assert.match(failure, /seed 42 violated "one order per request"/, failure);
  assert.deepEqual(
    JSON.parse(read(local(".chronos/failures/42.json"))),
    JSON.parse(read(fixture("retry-42.json"))),
  );
  save("retry.test.ts", fixed);
  vitest(["retry.test.ts"]);
  const wider = fixed.replace("seeds: [42n]", "seeds: 1000");
  assert.notEqual(wider, fixed);
  save("retry.test.ts", wider);
  tsc();
  vitest();
  console.log(
    "Strict consumer types, README, skill, exact failing capsule and 1,000-seed fix passed.",
  );
}

try {
  save("package.json", '{"private":true,"type":"module"}');
  npm(process.argv[2] ? resolve(process.argv[2]) : pack());
  await checkStandalone();
  checkExamples();
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
