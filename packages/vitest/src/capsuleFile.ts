import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";

/** Validation errors never echo file contents. */
export class InvalidCapsule extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidCapsule";
  }
}

const DEFAULT_MAX_CAPSULE_BYTES = 128 * 1024 * 1024;

function maxCapsuleBytes(): number {
  const raw = process.env.CHRONOS_MAX_CAPSULE_BYTES;
  if (raw === undefined || !/^\d{1,19}$/.test(raw)) return DEFAULT_MAX_CAPSULE_BYTES;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_MAX_CAPSULE_BYTES;
}

function tooLarge(limit: number): InvalidCapsule {
  return new InvalidCapsule(
    `capsule file is larger than the ${limit}-byte limit (set CHRONOS_MAX_CAPSULE_BYTES to raise it)`,
  );
}

// Only expose the operations we use so the bundled adapter declarations
// also work in projects that do not load ambient Node types.
interface CapsuleReader {
  stat(): Promise<{ size: number; isFile(): boolean }>;
  read(buffer: Uint8Array, offset: number, length: number): Promise<{ bytesRead: number }>;
}

/** Use the same descriptor for metadata and bytes. Read one extra byte at the
 * limit so an exact-size file succeeds and growth during the read is bounded. */
export async function readBoundedFile(file: CapsuleReader, limit: number): Promise<string> {
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new InvalidCapsule("capsule byte limit must be a non-negative safe integer");
  }
  const info = await file.stat();
  if (!info.isFile()) throw new InvalidCapsule("capsule must be a regular file");
  if (info.size > limit) throw tooLarge(limit);

  const buffer = Buffer.alloc(Math.min(64 * 1024, limit + 1));
  const decoder = new StringDecoder("utf8");
  let data = "";
  let remaining = limit;
  for (;;) {
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, remaining + 1));
    if (bytesRead === 0) return data + decoder.end();
    if (bytesRead > remaining) throw tooLarge(limit);
    data += decoder.write(buffer.subarray(0, bytesRead));
    remaining -= bytesRead;
  }
}

export async function readCapsuleFile(path: string): Promise<string> {
  const linkError = "capsule must be a regular file, not a symbolic link";
  // Windows lacks O_NOFOLLOW. Reject known links there before opening.
  if (!constants.O_NOFOLLOW && (await lstat(path)).isSymbolicLink()) {
    throw new InvalidCapsule(linkError);
  }
  // Nonblocking open lets us reject pipes even when no writer is present.
  const flags = constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW;
  const file = await open(path, flags).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ELOOP") throw new InvalidCapsule(linkError);
    throw err;
  });
  try {
    return await readBoundedFile(file, maxCapsuleBytes());
  } finally {
    await file.close();
  }
}
