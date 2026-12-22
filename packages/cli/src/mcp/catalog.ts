import { constants, type BigIntStats } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  parseCapsule,
  readBoundedFile,
  type FailureCapsule,
} from "@sx4im/chronos-vitest/engine";

// An MCP client can select an ID, never the root. No paths, hidden files,
// encoded separators or Windows alternate streams are valid IDs.
const FILE_ID = /^(?!.*\.\.)[A-Za-z0-9_-][A-Za-z0-9._-]{0,122}\.json$/;
const MAX_ENTRIES = 4096;
const MAX_BYTES = 32 * 1024 * 1024;

export function isCapsuleId(id: string): boolean {
  return id === "demo" || FILE_ID.test(id);
}

interface Root {
  path: string;
  dev: bigint;
  ino: bigint;
}

async function identifyDirectory(directory: string): Promise<Root> {
  try {
    if (!directory.trim()) throw new Error();
    const selected = resolve(directory);
    const info = await lstat(selected, { bigint: true });
    if (!info.isDirectory()) throw new Error();
    const root = {
      path: await realpath(selected),
      dev: info.dev,
      ino: info.ino,
    };
    await (await opendir(root.path)).close();
    await checkRoot(root);
    return root;
  } catch {
    throw new Error(
      "MCP --dir requires a readable directory. Symbolic links are unsupported.",
    );
  }
}

async function checkRoot(root: Root): Promise<void> {
  const info = await lstat(root.path, { bigint: true });
  if (!info.isDirectory() || info.dev !== root.dev || info.ino !== root.ino) {
    throw new Error("Capsule directory changed.");
  }
}

async function scan(root: Root) {
  await checkRoot(root);
  const names: string[] = [];
  let scanned = 0;
  for await (const entry of await opendir(root.path)) {
    if (entry.isFile() && FILE_ID.test(entry.name)) names.push(entry.name);
    if (++scanned === MAX_ENTRIES) break;
  }
  await checkRoot(root);
  return { names: names.sort(), scanLimitReached: scanned === MAX_ENTRIES };
}

async function inspect(root: Root, id: string) {
  if (!FILE_ID.test(id)) throw new Error("Invalid capsule ID.");
  await checkRoot(root);
  const path = join(root.path, id);
  const stat = await lstat(path, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || stat.size > MAX_BYTES) {
    throw new Error("Capsule unavailable.");
  }
  return { path, stat };
}

function checkIdentity(before: BigIntStats, stat: BigIntStats) {
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.dev !== before.dev ||
    stat.ino !== before.ino ||
    stat.size !== before.size ||
    stat.mtimeNs !== before.mtimeNs ||
    stat.ctimeNs !== before.ctimeNs
  ) {
    throw new Error("Capsule changed during read.");
  }
}

async function readEntry(
  root: Root,
  id: string,
  before: Awaited<ReturnType<typeof inspect>>,
) {
  // Pin the descriptor to the inspected entry and its exact byte budget.
  // Recheck the directory and entry after reading, before returning any data.
  const flags =
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW;
  const file = await open(before.path, flags);
  try {
    checkIdentity(before.stat, await file.stat({ bigint: true }));
    await checkRoot(root);
    const data = await readBoundedFile(file, Number(before.stat.size));
    checkIdentity(before.stat, (await inspect(root, id)).stat);
    return parseCapsule(data);
  } finally {
    await file.close();
  }
}

export async function createCatalog(demo: FailureCapsule, directory?: string) {
  const root =
    directory === undefined ? undefined : await identifyDirectory(directory);

  return {
    async get(id: string) {
      if (id === "demo") return demo;
      if (!root) throw new Error("Only the demo is available.");
      return readEntry(root, id, await inspect(root, id));
    },

    async list(offset: number, limit: number) {
      const { names, scanLimitReached } = root
        ? await scan(root)
        : { names: [], scanLimitReached: false };
      const ids = ["demo", ...names];
      const capsules = [];
      let remaining = MAX_BYTES;
      let index = offset;
      // Page over candidates. Invalid files produce no identifying output
      // and count toward the page's work limit. Never parse earlier pages.
      while (index < ids.length && index < offset + limit) {
        const id = ids[index]!;
        let recording = demo;
        if (root && id !== "demo") {
          try {
            const entry = await inspect(root, id);
            const size = Number(entry.stat.size);
            if (size > remaining) break;
            remaining -= size;
            recording = await readEntry(root, id, entry);
          } catch {
            index++;
            continue;
          }
        }
        const { seed, trace } = recording;
        capsules.push({
          id,
          seed,
          result: trace.result,
          events: trace.events.length,
        });
        index++;
      }
      return {
        capsules,
        nextOffset: index < ids.length ? index : null,
        scanLimitReached,
      };
    },
  };
}
