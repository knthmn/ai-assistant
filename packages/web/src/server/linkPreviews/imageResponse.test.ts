// @vitest-environment node
import { writeFile } from "node:fs/promises";

import { v7 } from "uuid";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { linkPreviewTable } from "@/server/database/linkPreview.schema";
import { linkPreviewImageResponse } from "@/server/linkPreviews/imageResponse";
import { useTestDependencies } from "@/server/testUtils";

describe("linkPreviewImageResponse", () => {
  const { getContainer, nukeAppState, signedInHeaders } = useTestDependencies();

  afterEach(() => {
    nukeAppState();
  });

  async function storePreview(
    status: "ready" | "failed",
    image: boolean,
  ): Promise<string> {
    const { database, linkPreview } = getContainer().cradle;
    const id = v7();
    database
      .insert(linkPreviewTable)
      .values({
        id,
        url: `https://example.com/${id}`,
        status,
        title: "Page",
        description: "",
        siteName: "",
        imageWidth: image ? 4 : null,
        imageHeight: image ? 2 : null,
        attempts: 1,
      })
      .run();
    await writeFile(linkPreview.imagePath(id), "webp bytes");
    return id;
  }

  function request(previewId: string, headers: HeadersInit = {}) {
    return linkPreviewImageResponse({
      request: new Request(
        `https://test.local/api/link-previews/${previewId}/image`,
        { headers },
      ),
      cradle: getContainer().cradle,
      previewId,
    });
  }

  it("serves the stored image to signed-in users with safe headers", async () => {
    const id = await storePreview("ready", true);
    const response = await request(id, signedInHeaders());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain(
      "sandbox",
    );
    expect(await response.text()).toBe("webp bytes");
  });

  it("refuses requests without a session", async () => {
    const id = await storePreview("ready", true);
    expect((await request(id)).status).toBe(401);
  });

  it("answers 404 for previews without a ready image and for bad ids", async () => {
    const headers = signedInHeaders();
    const noImage = await storePreview("ready", false);
    const failed = await storePreview("failed", true);
    for (const id of [noImage, failed, v7(), "../../etc/passwd"]) {
      expect((await request(id, headers)).status).toBe(404);
    }
  });
});
