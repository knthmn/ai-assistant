// @vitest-environment node
import { DEFAULT_IMAGE_LIMITS } from "@earendil-works/pi-durable/tools";
import { describe, expect, it } from "vite-plus/test";

import { createImageProcessor } from "@/server/agent/imageProcessor";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("createImageProcessor", () => {
  it("prepares a small image held in a pooled Buffer", async () => {
    const images = await createImageProcessor();

    const prepared = await images.prepare(
      PNG,
      "image/png",
      DEFAULT_IMAGE_LIMITS,
    );

    expect(prepared?.mimeType).toBe("image/png");
  });
});
