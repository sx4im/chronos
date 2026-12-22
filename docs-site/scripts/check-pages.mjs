// Check what a direct request can read before Vue or React has loaded.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const dist = new URL("../.vitepress/dist/", import.meta.url);
const read = (file) => readFile(new URL(file, dist), "utf8");
const sitemap = await read("sitemap.xml");
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const origin = "https://docs-site-chronos.vercel.app";
const descriptions = new Set();

for (const path of [
  "/",
  "/guide/quickstart",
  "/guide/agents",
  "/api/",
  "/inspector/",
]) {
  assert.ok(
    urls.includes(origin + path),
    path + " is missing from the sitemap",
  );
}

for (const url of urls) {
  const { origin: host, pathname } = new URL(url);
  assert.equal(host, origin);
  const file =
    pathname.slice(1) + (pathname.endsWith("/") ? "index.html" : ".html");
  const html = await read(file);
  assert.ok(
    html.includes('rel="canonical" href="' + url + '"'),
    file + " canonical",
  );
  const description = html.match(
    /<meta name="description" content="([^"]+)"/,
  )?.[1];
  assert.ok(
    description && !descriptions.has(description),
    file + " description",
  );
  descriptions.add(description);

  assert.ok(html.includes('rel="icon" href="/logo.svg"'), file + " favicon");
  const switches = html.match(/<button [^>]*VPSwitchAppearance[^>]*>/g) ?? [];
  assert.ok(switches.length, file + " theme switch");
  for (const tag of switches) {
    assert.match(
      tag,
      /aria-label="Dark mode"/,
      file + " switch name before hydration",
    );
  }
  assert.match(
    html,
    /DocSearch-Button-Keys" aria-hidden="true"/,
    file + " search shortcut",
  );
  assert.match(
    html,
    /DocSearch-Button-Placeholder">Search</,
    file + " search name",
  );
}

// The pager shows only the direction. Page titles still belong in the sidebar.
const api = await read("api/index.html");
const pager = api.match(/<nav class="prev-next"[^>]*>(.*?)<\/nav>/s)?.[1];
assert.ok(pager, "API reference pager");
assert.match(pager, /class="vpi-arrow-left" aria-hidden="true"/);
assert.match(pager, /class="vpi-arrow-right" aria-hidden="true"/);
assert.deepEqual(
  [...pager.matchAll(/<a [^>]*>(.*?)<\/a>/gs)].map(([, content]) =>
    content.replace(/<[^>]*>/g, "").trim(),
  ),
  ["Previous", "Next"],
);

// Keep the offline CLI viewer's favicon aligned with the hosted Inspector.
assert.equal(
  await readFile(new URL("../../packages/inspector/public/logo.svg", import.meta.url), "utf8"),
  await read("logo.svg"),
);

// Check the Inspector links and both downloadable scenarios.
for (const [page, scenario, seed] of [
  ["guide/replay", "retry", "42"],
  ["concepts/network", "partition", "19"],
]) {
  const html = await read(page + ".html");
  const capsule = scenario + "-" + seed + ".json";
  assert.ok(html.includes('href="/inspector/?capsule=/' + capsule + '"'));
  assert.ok(html.includes('href="/' + capsule + '"'));
  // A bare download attribute lets WebKit rename a JavaScript module to .jsm.
  const file = scenario + ".mjs";
  assert.ok(html.includes(`href="/${file}" download="${file}"`), page + " scenario filename");
  assert.equal(JSON.parse(await read(capsule)).seed, seed);
  assert.match(await read(file), /export function body\(/);
}

// The deprecation notices on all four legacy npm packages link here.
const quickstart = await read("guide/quickstart.html");
assert.match(quickstart, /id="upgrading-from-0-3"/);
assert.ok(quickstart.includes('href="https://www.npmjs.com/package/@sx4im/chronos"'));
assert.match(await read("404.html"), /name="robots" content="noindex"/);
console.log(
  "Verified metadata and initial navigation labels on",
  urls.length,
  "sitemap pages.",
);
