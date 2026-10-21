// @vitest-environment node
import { describe, expect, it } from "vite-plus/test";

import { handleRpcRequest } from "@/server/endpoints/rpcHandler";
import { useTestDependencies } from "@/server/testUtils";

const LIMIT = 1024;

function streamOf(...sizes: number[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const size of sizes) controller.enqueue(new Uint8Array(size));
      controller.close();
    },
  });
}

describe("handleRpcRequest", () => {
  const { getContainer, signedInHeaders } = useTestDependencies();

  async function send(body: ReadableStream<Uint8Array>, length?: number) {
    const headers = signedInHeaders();
    headers.set("x-csrf-token", "orpc");
    headers.set("content-type", "application/octet-stream");
    if (length !== undefined) headers.set("content-length", String(length));
    const request = new Request("https://test.local/api/rpc/chat/send", {
      method: "POST",
      headers,
      body,
      duplex: "half",
    } as RequestInit);
    return handleRpcRequest(
      request,
      { headers, cradle: getContainer().cradle },
      LIMIT,
    );
  }

  it("rejects a body above the limit without a content length", async () => {
    const response = await send(streamOf(LIMIT + 1));

    expect(response.status).toBe(413);
  });

  it("rejects chunks that pass the limit together", async () => {
    const response = await send(streamOf(LIMIT / 2, LIMIT / 2, 1));

    expect(response.status).toBe(413);
  });

  it("rejects a declared content length above the limit", async () => {
    const response = await send(streamOf(1), LIMIT + 1);

    expect(response.status).toBe(413);
  });

  it("passes a body within the limit to the procedure", async () => {
    const response = await send(streamOf(10));

    expect(response.status).toBe(400);
  });
});
