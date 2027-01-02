import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import test from "@playwright/test";

import { postChatMessage } from "./helpers/chat";
import { resetModels } from "./helpers/models";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

type ChatRequest = {
  tools?: { function: { name: string } }[];
  messages: { role: string }[];
};

function chunk(delta: Record<string, unknown>, finish: string | null = null) {
  return `data: ${JSON.stringify({
    id: "chatcmpl-e2e",
    object: "chat.completion.chunk",
    created: 0,
    model: "stub-model",
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

function replyTo(body: ChatRequest): string {
  const user = body.messages.findLast((message) => message.role === "user");
  const match = /(?:Hello|Hold) stub [0-9a-f-]{36}/.exec(JSON.stringify(user));
  return `Stub saw ${match?.[0] ?? "nothing"}`;
}

function startStub() {
  const authorizations: (string | undefined)[] = [];
  let summaries = 0;
  const held = Promise.withResolvers<undefined>();
  const server = createServer((request, response) => {
    authorizations.push(request.headers.authorization);
    if (request.method === "GET" && request.url === "/v1/models") {
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({ data: [{ id: "other-model" }, { id: "stub-model" }] }),
      );
      return;
    }
    if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
      response.statusCode = 404;
      response.end();
      return;
    }
    void readBody(request).then(async (text) => {
      const body = JSON.parse(text) as ChatRequest;
      const holds = JSON.stringify(body.messages.slice(-2)).includes(
        "Hold stub",
      );
      const answered = body.messages.at(-1)?.role === "tool";
      response.setHeader("content-type", "text/event-stream");
      const summary = !body.tools?.length;
      if (summary) summaries++;
      if (answered && holds) await held.promise;
      if (answered || summary) {
        response.write(
          chunk({
            role: "assistant",
            content: summary ? "Earlier test messages." : "Done.",
          }),
        );
        response.write(chunk({}, "stop"));
      } else {
        response.write(
          chunk({
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "call_e2e",
                type: "function",
                function: {
                  name: "add_message",
                  arguments: JSON.stringify({
                    level: "normal",
                    status: holds ? "working" : "done",
                    thread: "main",
                    text: replyTo(body),
                  }),
                },
              },
            ],
          }),
        );
        response.write(chunk({}, "tool_calls"));
      }
      response.end("data: [DONE]\n\n");
    });
  });
  return {
    server,
    authorizations,
    release: () => {
      held.resolve(undefined);
    },
    get summaries() {
      return summaries;
    },
  };
}

test.describe("OpenAI-compatible endpoints", () => {
  let stub: ReturnType<typeof startStub>;
  let server: Server;

  test.beforeEach(async () => {
    stub = startStub();
    server = stub.server;
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
  });

  test.afterEach(async ({ page }) => {
    stub.release();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    const settings = await page.request.post("/api/rpc/models/get", {
      headers: { "x-csrf-token": "orpc" },
      data: { json: null, meta: [] },
    });
    const { json } = (await settings.json()) as {
      json: { providers: { id: string; endpoint: unknown }[] };
    };
    for (const provider of json.providers) {
      if (provider.endpoint === null) continue;
      await page.request.post("/api/rpc/models/removeEndpoint", {
        headers: { "x-csrf-token": "orpc" },
        data: { json: { id: provider.id }, meta: [] },
      });
    }
    await resetModels(page);
  });

  test("adds an endpoint and gets a reply after context compaction", async ({
    page,
  }, testInfo) => {
    test.slow();
    const { port } = server.address() as AddressInfo;
    const name = `Stub ${testInfo.project.name}`;

    await page.goto("/settings/models");
    await waitForHydration(page);
    await page.getByRole("button", { name: "Add provider" }).click();
    const dialog = page.getByRole("dialog", { name: "Add provider" });
    await dialog.getByRole("combobox", { name: "Provider" }).click();
    await page
      .getByRole("option", { name: "OpenAI-compatible endpoint" })
      .click();
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await dialog.getByLabel("Base URL").fill(`http://127.0.0.1:${port}/v1`);
    await dialog.getByRole("button", { name: "Load models" }).click();
    await dialog.getByRole("button", { name: "Show models" }).click();
    await page.getByRole("option", { name: "stub-model" }).click();
    await expect(dialog.getByLabel("Model ID")).toHaveValue("stub-model");
    await dialog.getByRole("button", { name: "Add endpoint" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("button", { name: `Edit ${name}` }),
    ).toBeVisible();

    await page.getByRole("button", { name: /^Medium Primary / }).click();
    const primary = page.getByRole("dialog", {
      name: "Primary model of the medium tier",
    });
    await primary.getByRole("combobox", { name: "Provider" }).click();
    await page.getByRole("option", { name, exact: true }).click();
    await primary.getByRole("button", { name: "Show models" }).click();
    await page.getByRole("option", { name: "stub-model" }).click();
    await primary.getByRole("button", { name: "Save" }).click();
    await expect(primary).toBeHidden();

    await page.goto("/");
    await waitForHydration(page);
    for (let index = 0; index < 2; index++) {
      const history = `Hello stub ${randomUUID()}`;
      await postChatMessage(
        page,
        `${history} ${"synthetic history ".repeat(1024)}`,
      );
      await expect(
        page.getByRole("article").getByText(`Stub saw ${history}`),
      ).toBeVisible();
    }
    const greeting = `Hello stub ${randomUUID()}`;
    await postChatMessage(page, greeting);
    await page.goto("/");
    await waitForHydration(page);
    await expect(
      page.getByRole("article").getByText(`Stub saw ${greeting}`),
    ).toBeVisible({
      timeout: 30_000,
    });

    const working = page
      .getByText("Assistant is working…")
      .filter({ visible: true });
    await expect(working).toHaveCount(0);
    const hold = `Hold stub ${randomUUID()}`;
    await postChatMessage(page, hold);
    const partial = page.getByRole("article").getByText(`Stub saw ${hold}`);
    await expect(partial).toBeVisible();
    await expect(working).toBeVisible();
    await page.reload();
    await waitForHydration(page);
    await expect(partial).toBeVisible();
    await expect(working).toBeVisible();
    stub.release();
    await expect(working).toHaveCount(0);

    expect(stub.summaries).toBeGreaterThan(0);
    expect(stub.authorizations).toContain("Bearer unused");
  });
});
