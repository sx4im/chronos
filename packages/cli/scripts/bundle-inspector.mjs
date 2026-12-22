import { access, cp } from "node:fs/promises";

// Build order is declared by the workspace devDependency. Never publish
// dev-server source maps or require a separate Inspector installation.
const source = new URL("../../inspector/dist/", import.meta.url);
const target = new URL("../dist/inspector/", import.meta.url);
await access(new URL("index.html", source));
await cp(source, target, {
  recursive: true,
  filter: (file) => !file.endsWith(".map"),
});
