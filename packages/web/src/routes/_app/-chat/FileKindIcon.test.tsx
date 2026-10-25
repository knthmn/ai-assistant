import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { FileKindIcon } from "./FileKindIcon";

function iconClass(mediaType: string, name: string) {
  const { container } = render(
    <FileKindIcon mediaType={mediaType} name={name} />,
  );
  return container.querySelector("svg")?.getAttribute("class");
}

describe("FileKindIcon", () => {
  it.each([
    ["image/png", "photo.png", "lucide-file-image"],
    ["video/mp4", "clip.mp4", "lucide-file-video-camera"],
    ["audio/mpeg", "song.mp3", "lucide-file-headphone"],
    ["application/json", "data.json", "lucide-file-braces"],
    ["text/csv", "table.csv", "lucide-file-spreadsheet"],
    ["application/zip", "files.zip", "lucide-file-archive"],
    ["application/pdf", "paper.pdf", "lucide-file-text"],
    ["text/plain", "script.py", "lucide-file-code"],
    ["", "notes.md", "lucide-file-text"],
    ["application/octet-stream", "blob.bin", "lucide-file "],
  ])("shows the icon for %s %s", (mediaType, name, expected) => {
    expect(`${iconClass(mediaType, name) ?? ""} `).toContain(expected);
  });
});
