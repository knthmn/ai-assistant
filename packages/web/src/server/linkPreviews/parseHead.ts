import { Parser } from "htmlparser2";

export type PageMeta = {
  title: string;
  description: string;
  siteName: string;
  imageUrl: string | undefined;
};

const TITLE_MAX_LENGTH = 300;
const DESCRIPTION_MAX_LENGTH = 500;
const SITE_NAME_MAX_LENGTH = 100;
const CHARSET_SNIFF_BYTES = 1024;
const META_CHARSET = /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/iu;

const IMAGE_KEYS = [
  "og:image",
  "og:image:url",
  "og:image:secure_url",
  "twitter:image",
  "twitter:image:src",
] as const;

function clean(value: string | undefined, maxLength: number): string {
  const text = (value ?? "").replace(/\s+/gu, " ").trim();
  return text.length > maxLength
    ? `${text.slice(0, maxLength - 1).trimEnd()}…`
    : text;
}

function firstText(...values: (string | undefined)[]): string | undefined {
  return values.find((value) => value !== undefined && value.trim() !== "");
}

function charsetOf(contentType: string, body: Uint8Array): string {
  const header = /charset\s*=\s*"?([\w.:-]+)/iu.exec(contentType)?.[1];
  if (header !== undefined) return header;
  const start = Buffer.from(body.subarray(0, CHARSET_SNIFF_BYTES)).toString(
    "latin1",
  );
  return META_CHARSET.exec(start)?.[1] ?? "utf-8";
}

export function decodeHtml(body: Uint8Array, contentType: string): string {
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charsetOf(contentType, body));
  } catch {
    decoder = new TextDecoder("utf-8");
  }
  return decoder.decode(body);
}

function webUrl(value: string | undefined, base: string): string | undefined {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed === "") return undefined;
  if (!URL.canParse(trimmed, base)) return undefined;
  const url = new URL(trimmed, base);
  return url.protocol === "http:" || url.protocol === "https:"
    ? url.href
    : undefined;
}

export function parseHead(html: string, pageUrl: string): PageMeta {
  const meta = new Map<string, string>();
  let title = "";
  let inTitle = false;
  let done = false;
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (done) return;
        if (name === "body") {
          done = true;
        } else if (name === "title") {
          inTitle = title === "";
        } else if (name === "meta") {
          const key = (
            attributes["property"] ??
            attributes["name"] ??
            ""
          ).toLowerCase();
          const content = attributes["content"];
          if (key !== "" && content !== undefined && !meta.has(key)) {
            meta.set(key, content);
          }
        }
      },
      ontext(text) {
        if (inTitle && !done) title += text;
      },
      onclosetag(name) {
        if (name === "title") inTitle = false;
        if (name === "head") done = true;
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();

  const image = IMAGE_KEYS.map((key) => webUrl(meta.get(key), pageUrl)).find(
    (url) => url !== undefined,
  );
  return {
    title: clean(
      firstText(meta.get("og:title"), meta.get("twitter:title"), title),
      TITLE_MAX_LENGTH,
    ),
    description: clean(
      firstText(
        meta.get("og:description"),
        meta.get("twitter:description"),
        meta.get("description"),
      ),
      DESCRIPTION_MAX_LENGTH,
    ),
    siteName: clean(meta.get("og:site_name"), SITE_NAME_MAX_LENGTH),
    imageUrl: image,
  };
}
