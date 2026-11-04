import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { CameraDeniedError, photoName, takeNativePhoto } from "./camera";

const mocks = vi.hoisted(() => ({ takePhoto: vi.fn(), deleteFile: vi.fn() }));

vi.mock("@capacitor/camera", () => ({
  Camera: { takePhoto: mocks.takePhoto },
}));

vi.mock("@capacitor/filesystem", () => ({
  Filesystem: { deleteFile: mocks.deleteFile },
}));

function codedError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

describe("photoName", () => {
  it("names the photo after the local time", () => {
    expect(photoName(new Date(2026, 0, 2, 3, 4, 5))).toBe(
      "photo-2026-01-02-030405.jpg",
    );
  });
});

describe("takeNativePhoto", () => {
  beforeEach(() => {
    mocks.takePhoto.mockReset();
    mocks.deleteFile.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("reads the photo into a JPEG file", async () => {
    vi.useFakeTimers({ now: new Date(2026, 4, 6, 7, 8, 9) });
    mocks.takePhoto.mockResolvedValue({
      uri: "file:///cache/photo.jpg",
      webPath: "https://app.test/_capacitor_file_/photo.jpg",
    });
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response("jpeg", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const photo = await takeNativePhoto();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://app.test/_capacitor_file_/photo.jpg",
    );
    expect(photo?.name).toBe("photo-2026-05-06-070809.jpg");
    expect(photo?.type).toBe("image/jpeg");
    expect(await photo?.text()).toBe("jpeg");
    expect(mocks.deleteFile).toHaveBeenCalledWith({
      path: "file:///cache/photo.jpg",
    });
  });

  it("deletes the cached photo when it cannot be read", async () => {
    mocks.takePhoto.mockResolvedValue({
      uri: "file:///cache/photo.jpg",
      webPath: "https://app.test/_capacitor_file_/photo.jpg",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("", { status: 404 }))),
    );

    await expect(takeNativePhoto()).rejects.toThrow("Could not read the photo");
    expect(mocks.deleteFile).toHaveBeenCalledWith({
      path: "file:///cache/photo.jpg",
    });
  });

  it("returns nothing when the user cancels", async () => {
    mocks.takePhoto.mockRejectedValue(
      codedError("OS-PLUG-CAMR-0006", "Couldn't take photo"),
    );

    await expect(takeNativePhoto()).resolves.toBeUndefined();
  });

  it("reports an error that only mentions a cancel", async () => {
    mocks.takePhoto.mockRejectedValue(new Error("Request cancelled by host"));

    await expect(takeNativePhoto()).rejects.toThrow(
      "Request cancelled by host",
    );
  });

  it("reports a denied camera permission", async () => {
    mocks.takePhoto.mockRejectedValue(
      codedError("OS-PLUG-CAMR-0003", "Couldn't access camera"),
    );

    await expect(takeNativePhoto()).rejects.toBeInstanceOf(CameraDeniedError);
  });

  it("passes other camera errors on", async () => {
    mocks.takePhoto.mockRejectedValue(
      codedError("OS-PLUG-CAMR-0007", "No camera available"),
    );

    await expect(takeNativePhoto()).rejects.toThrow("No camera available");
  });
});
