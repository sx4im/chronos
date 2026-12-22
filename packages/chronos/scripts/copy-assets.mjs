import { access, cp, readFile, rm, writeFile } from "node:fs/promises";

const assets = [
  ["../../inspector/dist/", "inspector", "index.html"],
  ["../../../skills/chronos/", "skills/chronos", "SKILL.md"],
];
for (const [source, folder, required] of assets) {
  const from = new URL(source, import.meta.url);
  const to = new URL(`../dist/${folder}/`, import.meta.url);
  await access(new URL(required, from));
  await cp(from, to, {
    recursive: true,
    filter: (file) => !file.endsWith(".map"),
  });
}

// pnpm resolves workspace:* devDependencies asynchronously when packing.
// Stage the public manifest without those private, build-only dependencies
// so release archives are reproducible and list only consumer requirements.
const root = new URL("../", import.meta.url);
const staging = new URL("build/", root);
const metadata = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const { devDependencies, scripts, publishConfig, ...manifest } = metadata;
manifest.publishConfig = { access: publishConfig.access };
await rm(staging, { recursive: true, force: true });
for (const name of ["dist", "README.md", "LICENSE"]) {
  await cp(new URL(name, root), new URL(name, staging), { recursive: true });
}
await writeFile(new URL("package.json", staging), JSON.stringify(manifest, null, 2) + "\n");
