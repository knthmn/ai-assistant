import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";

export async function createImageProcessor(): Promise<ImageProcessor> {
  const images = await createNodePhotonImages();
  return {
    prepare: (bytes, mimeType, limits) =>
      images.prepare(new Uint8Array(bytes), mimeType, limits),
  };
}
