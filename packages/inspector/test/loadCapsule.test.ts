import { describe, expect, it, vi } from "vitest";
import { loadCapsule, readResponse } from "../src/loadCapsule.js";
import { isSameOriginCapsuleUrl } from "../src/capsule.js";
import recorded from "./fixtures/large-time-77.json";

describe("opening a capsule", () => {
  it("rejects authority slashes and both backslash variants without fetching", async () => {
    const signal = new AbortController().signal;
    for (const url of ["//evil.test/x", "/\\evil.test/x", "/\\/evil.test/x"]) {
      expect(isSameOriginCapsuleUrl(url)).toBe(false);
      await expect(loadCapsule(url, signal)).rejects.toThrow("same-origin");
    }
    expect(isSameOriginCapsuleUrl("/capsule")).toBe(true);
  });

  it("enforces the limit before materializing large files", async () => {
    const text = vi.fn();
    const oversized = { size: 128 * 1024 * 1024 + 1, text } as unknown as File;
    await expect(loadCapsule(oversized, new AbortController().signal)).rejects.toThrow("128 MiB");
    expect(text).not.toHaveBeenCalled();
  });

  it("checks the length header and the decompressed size separately", async () => {
    const early = new Response("ok", { headers: { "content-length": "10000000" } });
    await expect(readResponse(early, 3)).rejects.toThrow("limit");
    const late = new Response("not ok", { headers: { "content-length": "2" } });
    await expect(readResponse(late, 3)).rejects.toThrow("limit");
    await expect(readResponse(new Response("data"), 3)).rejects.toThrow("limit");
    await expect(readResponse(new Response(null, { status: 404 }))).rejects.toThrow("404");
  });

  it("decodes split UTF-8 sequences without counting characters as bytes", async () => {
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(Uint8Array.of(0xe2));
          controller.enqueue(Uint8Array.of(0x86, 0x92));
          controller.close();
        },
      }),
    );
    await expect(readResponse(response, 3)).resolves.toBe("→");
  });

  it("honors cancellation after a file read and loads a fresh selection", async () => {
    const controller = new AbortController();
    const file = new File([JSON.stringify(recorded)], "trace.json");
    const pending = loadCapsule(file, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(loadCapsule(file, new AbortController().signal)).resolves.toMatchObject({ seed: "77" });
  });
});
