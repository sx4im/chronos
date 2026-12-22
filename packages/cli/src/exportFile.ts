import { lstat, open, rename, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CapsulePathRefused } from "./util.js";

// Keep at most one batch plus one validated row in memory. In particular, do
// not flatten a large trace into a second string before writing the report.
function* batches(lines: Iterable<string>): Generator<string> {
  let batch = "";
  for (const line of lines) {
    batch += line;
    if (batch.length >= 64 * 1024) {
      yield batch;
      batch = "";
    }
  }
  if (batch) yield batch;
}

let sequence = 0;

/** Preserve regular report replacement without ever truncating the source
 * or writing through a link. Publish completed output with a single rename. */
export async function writeExport(
  source: string,
  target: string,
  lines: Iterable<string>,
): Promise<void> {
  const existing = await lstat(target, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (existing) {
    if (existing.isSymbolicLink())
      throw new CapsulePathRefused("refusing to write through a symbolic link");
    if (!existing.isFile()) throw new CapsulePathRefused("destination must be a regular file");
    const input = await stat(source, { bigint: true });
    if (input.dev === existing.dev && input.ino === existing.ino) {
      throw new CapsulePathRefused("destination is the source capsule");
    }
    if (existing.nlink > 1n) throw new CapsulePathRefused("destination has multiple hard links");
  }

  const temp = join(dirname(target), `.chronos-export-${process.pid}-${sequence++}.tmp`);
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(batches(lines));
    } finally {
      await file.close();
    }
    await rename(temp, target);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}
