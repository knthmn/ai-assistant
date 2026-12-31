import { randomUUID } from "node:crypto";

import test from "@playwright/test";

import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { chatFileInput } from "./helpers/chat";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

function pdfOf(text: string): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${String(text.length + 30)} >>\nstream\nBT /F1 24 Tf 40 100 Td (${text}) Tj ET\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

function wavOf(samples: number): Buffer {
  const data = Buffer.alloc(samples * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

test.describe("File previews", () => {
  test("previews text, PDF, audio and other files in the viewer", async ({
    page,
  }) => {
    const policyErrors: string[] = [];
    page.on("console", (message) => {
      if (/(?:worker|script|connect)-src/i.test(message.text())) {
        policyErrors.push(message.text());
      }
    });
    const tag = randomUUID().slice(0, 8);
    const code = `script-${tag}.py`;
    const pdf = `report-${tag}.pdf`;
    const sound = `sound-${tag}.wav`;
    const archive = `archive-${tag}.zip`;
    await page.goto("/");
    await waitForHydration(page);

    await chatFileInput(page).setInputFiles([
      {
        name: code,
        mimeType: "text/x-python",
        buffer: Buffer.from(`def hello():\n    return "<b>${tag}</b>"\n`),
      },
      { name: pdf, mimeType: "application/pdf", buffer: pdfOf(tag) },
      { name: sound, mimeType: "audio/wav", buffer: wavOf(800) },
      {
        name: archive,
        mimeType: "application/zip",
        buffer: Buffer.from("PK"),
      },
    ]);
    await page.getByRole("textbox", { name: "Message" }).fill(`Files ${tag}`);
    await page.getByRole("button", { name: "Send" }).click();

    const thread = page.getByRole("region", { name: "Messages" });
    await expect(thread.getByLabel(sound, { exact: true })).toBeVisible();
    await thread.getByRole("link", { name: new RegExp(code) }).click();

    const viewer = page.getByRole("dialog", { name: "Media viewer" });
    await expect(viewer).toBeVisible();
    const text = viewer.locator("pre");
    await expect(text).toHaveText(`def hello():\n    return "<b>${tag}</b>"\n`);
    await expect(text.locator("b")).toHaveCount(0);
    await expect(
      text.locator("span[style*='--code-light']").first(),
    ).toBeAttached();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await viewer.getByRole("button", { name: "Next file" }).click();
    await expect(viewer.getByTitle(pdf, { exact: true })).toBeVisible();
    await expect(
      viewer.getByRole("img", { name: "Page 1 of 1" }),
    ).toBeVisible();
    await expect(
      viewer.getByText("Page 1 of 1", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        viewer
          .getByRole("img", { name: "Page 1 of 1" })
          .evaluate((canvas: HTMLCanvasElement) => canvas.width),
      )
      .toBeGreaterThan(0);

    await viewer.getByRole("button", { name: "Next file" }).click();
    await expect(
      viewer.getByTitle(sound, { exact: true }).first(),
    ).toBeVisible();
    await expect(viewer.locator(`audio[aria-label="${sound}"]`)).toBeVisible();

    await viewer.getByRole("button", { name: "Next file" }).click();
    await expect(
      viewer.getByText("No preview for this type of file."),
    ).toBeVisible();
    const download = page.waitForEvent("download");
    await viewer.getByRole("link", { name: "Download file" }).click();
    expect((await download).suggestedFilename()).toBe(archive);
    expect(policyErrors).toEqual([]);
  });

  test("serves audio inline with ranges", async ({ page }) => {
    const tag = randomUUID().slice(0, 8);
    const sound = `range-${tag}.wav`;
    await page.goto("/");
    await waitForHydration(page);
    await chatFileInput(page).setInputFiles([
      { name: sound, mimeType: "audio/wav", buffer: wavOf(100) },
    ]);
    await page.getByRole("button", { name: "Send" }).click();

    const player = page
      .getByRole("region", { name: "Messages" })
      .getByLabel(sound, { exact: true });
    await expect(player).toBeVisible();
    const src = await player.getAttribute("src");

    const full = await page.request.get(src ?? "");
    expect(full.status()).toBe(200);
    expect(full.headers()).toMatchObject({
      "content-type": "audio/wav",
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    });
    const part = await page.request.get(src ?? "", {
      headers: { Range: "bytes=4-7" },
    });
    expect(part.status()).toBe(206);
    expect(part.headers()["content-range"]).toBe("bytes 4-7/244");
    expect(await part.body()).toHaveLength(4);
    const outside = await page.request.get(src ?? "", {
      headers: { Range: "bytes=999-" },
    });
    expect(outside.status()).toBe(416);
  });
});
