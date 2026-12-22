import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import { startMcp } from "../src/mcp/server.js";

it("serves newline-delimited stdio with a 2025 client and JSON text fallback", async () => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const lines = createInterface({ input: stdout });
  const responses = lines[Symbol.asyncIterator]();
  const server = await startMcp(new StdioServerTransport(stdin, stdout));
  const send = (request: object) =>
    stdin.write(JSON.stringify({ jsonrpc: "2.0", ...request }) + "\n");

  try {
    send({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        clientInfo: { name: "chronos-wire-test", version: "1" },
        capabilities: {},
      },
    });
    expect(JSON.parse((await responses.next()).value!)).toMatchObject({
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        serverInfo: { name: "chronos" },
      },
    });
    send({ method: "notifications/initialized" });
    send({
      id: 2,
      method: "tools/call",
      params: { name: "chronos_list_capsules", arguments: {} },
    });
    const reply = JSON.parse((await responses.next()).value!);
    expect(reply).toMatchObject({
      id: 2,
      result: { structuredContent: { capsules: [{ id: "demo", seed: "42" }] } },
    });
    expect(JSON.parse(reply.result.content[0].text)).toEqual(
      reply.result.structuredContent,
    );
  } finally {
    await server.close();
    lines.close();
    stdin.destroy();
    stdout.destroy();
  }
});
