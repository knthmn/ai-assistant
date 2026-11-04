import { describe, expect, it } from "vite-plus/test";

import { codeLanguage, previewKind } from "./previewKind";

describe("previewKind", () => {
  it.each([
    ["photo.png", "image/png", "image"],
    ["clip.mp4", "video/mp4", "video"],
    ["clip.webm", "video/webm", "video"],
    ["song.mp3", "audio/mpeg", "audio"],
    ["voice.wav", "audio/wav", "audio"],
    ["clip.mov", "video/quicktime", "other"],
    ["song.flac", "audio/flac", "other"],
    ["report.pdf", "application/pdf", "pdf"],
    ["notes.txt", "text/plain", "text"],
    ["data.json", "application/json", "text"],
    ["main.ts", "video/mp2t", "text"],
    ["build.log", "application/octet-stream", "text"],
    ["drawing.svg", "image/svg+xml", "text"],
    ["archive.zip", "application/zip", "other"],
    ["photo.heic", "image/heic", "other"],
  ] as const)("shows %s (%s) as %s", (name, mediaType, kind) => {
    expect(previewKind({ name, mediaType })).toBe(kind);
  });
});

describe("codeLanguage", () => {
  it.each([
    ["main.TS", "typescript"],
    ["App.tsx", "tsx"],
    ["script.py", "python"],
    ["run.sh", "shellscript"],
    ["config.yml", "yaml"],
    ["notes.txt", undefined],
    ["Makefile", undefined],
  ] as const)("picks the language of %s", (name, language) => {
    expect(codeLanguage(name)).toBe(language);
  });
});
