import { capsuleParamError, isSameOriginCapsuleUrl, parseCapsule, type ParsedCapsule } from "./capsule.js";

export type CapsuleSource =
  | { kind: "demo" | "file"; capsule: ParsedCapsule; filename: string }
  | { kind: "loading"; filename: string }
  | { kind: "error"; error: string };

const MAX_CAPSULE_BYTES = 128 * 1024 * 1024;

function checkBytes(size: number, limit: number): void {
  if (size > limit) throw new Error(`Capsule exceeds the browser limit of ${limit / (1024 * 1024)} MiB.`);
}

// Content-Length can be missing or describe the compressed body. Count the
// bytes delivered to the decoder too, before allocating the parsed object.
export async function readResponse(response: Response, limit = MAX_CAPSULE_BYTES): Promise<string> {
  if (!response.ok) throw new Error(`Could not fetch the capsule (HTTP ${response.status}).`);
  if (!response.body) throw new Error("The capsule response was empty.");
  const reader = response.body.getReader();
  try {
    checkBytes(Number(response.headers.get("content-length")), limit);
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      checkBytes(bytes, limit);
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function loadCapsule(source: File | string, signal: AbortSignal): Promise<ParsedCapsule> {
  signal.throwIfAborted();
  let text: string;
  if (typeof source === "string") {
    if (!isSameOriginCapsuleUrl(source)) throw new Error(capsuleParamError(source));
    text = await readResponse(await fetch(source, { signal, mode: "same-origin", redirect: "error" }));
  } else {
    checkBytes(source.size, MAX_CAPSULE_BYTES);
    text = await source.text();
  }
  signal.throwIfAborted();
  return parseCapsule(text);
}
