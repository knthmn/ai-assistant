import { describe, expect, it } from "vite-plus/test";

import { detectMediaType } from "@/server/uploads/mediaType";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
const GIF = new TextEncoder().encode("GIF89a");
const WEBP = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
const TEXT = new TextEncoder().encode("hello");

describe("detectMediaType", () => {
  it.each([
    [PNG, "image/png"],
    [JPEG, "image/jpeg"],
    [GIF, "image/gif"],
    [WEBP, "image/webp"],
  ])("finds an image by its bytes %#", (head, expected) => {
    expect(
      detectMediaType({ head, name: "x.bin", declaredType: "text/plain" }),
    ).toBe(expected);
  });

  it("does not trust a declared image type", () => {
    expect(
      detectMediaType({ head: TEXT, name: "x.png", declaredType: "image/png" }),
    ).toBe("application/octet-stream");
  });

  it("keeps a declared type that is not an inline image", () => {
    expect(
      detectMediaType({
        head: TEXT,
        name: "x",
        declaredType: "Application/PDF",
      }),
    ).toBe("application/pdf");
  });

  it("guesses from the extension without a declared type", () => {
    expect(detectMediaType({ head: TEXT, name: "notes.md" })).toBe(
      "text/markdown",
    );
  });

  it.each(["", "not a type", "text/html; charset=utf-8"])(
    "ignores the invalid declared type %j",
    (declaredType) => {
      expect(detectMediaType({ head: TEXT, name: "x", declaredType })).toBe(
        "application/octet-stream",
      );
    },
  );

  it("does not show an SVG inline", () => {
    expect(detectMediaType({ head: TEXT, name: "x.svg" })).toBe(
      "image/svg+xml",
    );
  });

  it.each([
    ["audio/x-m4a", "audio/mp4"],
    ["audio/m4a", "audio/mp4"],
    ["audio/mp3", "audio/mpeg"],
    ["audio/x-wav", "audio/wav"],
    ["audio/wave", "audio/wav"],
    ["audio/vnd.wave", "audio/wav"],
  ])("stores the declared alias %s as %s", (declaredType, expected) => {
    expect(detectMediaType({ head: TEXT, name: "x", declaredType })).toBe(
      expected,
    );
  });

  it.each([
    ["voice.m4a", "audio/mp4"],
    ["voice.wav", "audio/wav"],
  ])("guesses %s as %s", (name, expected) => {
    expect(detectMediaType({ head: TEXT, name })).toBe(expected);
  });
});
