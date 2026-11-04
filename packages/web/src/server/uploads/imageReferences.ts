import { isInlineImage } from "@/definitions/attachment.defn";
import {
  findImageFile,
  imageFileName,
  imageSources,
} from "@/lib/markdownImages";

export type ImageReferenceError = {
  type: "INVALID_IMAGE_REFERENCE";
  data: { message: string };
};

export function checkImageReferences(
  text: string,
  files: readonly { name: string; mediaType: string }[],
): ImageReferenceError | undefined {
  for (const source of imageSources(text)) {
    const file = findImageFile(files, source);
    if (file === undefined) {
      const names =
        files.length === 0
          ? "The message has no files."
          : `The files of this message are ${files.map((item) => JSON.stringify(item.name)).join(", ")}.`;
      return invalid(
        `The image ${JSON.stringify(imageFileName(source))} is not a file of this message. Attach the image with files and refer to it by its file name, for example ![Map](map.png). Images from URLs are not shown. ${names}`,
      );
    }
    if (!isInlineImage(file.mediaType)) {
      return invalid(
        `${file.name} is ${file.mediaType}. Only PNG, JPEG, GIF and WebP images show in the text.`,
      );
    }
  }
  return undefined;
}

function invalid(message: string): ImageReferenceError {
  return { type: "INVALID_IMAGE_REFERENCE", data: { message } };
}
