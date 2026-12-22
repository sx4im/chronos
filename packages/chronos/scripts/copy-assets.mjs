import { access, cp } from "node:fs/promises";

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
