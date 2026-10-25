import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

import { WebError } from "@/server/web/errors";

export interface PageResult {
  url: string;
  title?: string;
  contentType: string;
  content: string;
  truncated: boolean;
}

interface ExtractPageInput {
  url: string;
  body: Uint8Array;
  contentType: string;
  inputTruncated: boolean;
}

export const MAX_CONTENT_BYTES = 50 * 1024;
const MAX_DOM_ELEMENTS = 50_000;
const UNSUPPORTED_CONTENT_MESSAGE =
  "The response content type is not supported.";
const INVALID_ENCODING_MESSAGE =
  "The response uses an unsupported text encoding.";
const INVALID_HTML_MESSAGE = "The response does not contain valid HTML.";
const INPUT_TRUNCATION_NOTE =
  "[The response was truncated while it was downloaded.]";
const OUTPUT_TRUNCATION_NOTE =
  "[The extracted content was truncated to the 50 KiB output limit.]";

const textEncoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function unsupportedContent(): never {
  throw new WebError("UNSUPPORTED_CONTENT", UNSUPPORTED_CONTENT_MESSAGE);
}

function parseContentType(value: string): {
  mediaType: string;
  charset: string | undefined;
} {
  const segments = value.split(";");
  const mediaType = segments.shift()?.trim().toLowerCase() ?? "";
  if (!/^[!#$%&'*+.^_`|~\w-]+\/[!#$%&'*+.^_`|~\w-]+$/.test(mediaType)) {
    unsupportedContent();
  }

  let charset: string | undefined;
  for (const segment of segments) {
    const match = /^\s*charset\s*=\s*(?:"([^"]*)"|([^\s;]+))\s*$/i.exec(
      segment,
    );
    if (!match) continue;
    const nextCharset = (match[1] ?? match[2] ?? "").trim().toLowerCase();
    if (!nextCharset || (charset && charset !== nextCharset)) {
      unsupportedContent();
    }
    charset = nextCharset;
  }

  return { mediaType, charset };
}

function decodeBody(body: Uint8Array, charset: string | undefined): string {
  try {
    return new TextDecoder(charset ?? "utf-8").decode(body);
  } catch {
    throw new WebError("INVALID_RESPONSE", INVALID_ENCODING_MESSAGE);
  }
}

function removeElementsPastLimit(document: Document): void {
  const elements = document.querySelectorAll("*");
  for (let index = elements.length - 1; index >= MAX_DOM_ELEMENTS; index -= 1) {
    elements[index]?.remove();
  }
}

function sanitizeContent(root: ParentNode, url: string): void {
  root
    .querySelectorAll(
      "base, script, style, form, nav, iframe, object, embed, link, noscript, template",
    )
    .forEach((element) => {
      element.remove();
    });

  const linkAttributes = [
    ...Array.from(root.querySelectorAll("a[href]"), (element) => ({
      attribute: "href",
      element,
    })),
    ...Array.from(root.querySelectorAll("img[src]"), (element) => ({
      attribute: "src",
      element,
    })),
  ];

  linkAttributes.forEach(({ attribute, element }) => {
    const target = element.getAttribute(attribute);
    if (!target) {
      element.removeAttribute(attribute);
      return;
    }

    try {
      const resolved = new URL(target, url);
      if (
        (resolved.protocol !== "http:" && resolved.protocol !== "https:") ||
        resolved.username ||
        resolved.password
      ) {
        element.removeAttribute(attribute);
        return;
      }
      element.setAttribute(attribute, resolved.href);
    } catch {
      element.removeAttribute(attribute);
    }
  });
}

function createMarkdown(content: HTMLElement): string {
  const turndown = new TurndownService({
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    headingStyle: "atx",
    strongDelimiter: "**",
  });
  turndown.use(gfm);
  return turndown.turndown(content);
}

function extractHtml(
  body: string,
  url: string,
  mediaType: string,
): { content: string; title?: string } {
  let dom: JSDOM;
  try {
    dom = new JSDOM(body, { contentType: mediaType, url });
  } catch {
    throw new WebError("INVALID_RESPONSE", INVALID_HTML_MESSAGE);
  }

  try {
    const { document } = dom.window;
    removeElementsPastLimit(document);
    sanitizeContent(document, url);

    let readable = null;
    try {
      readable = new Readability(document.cloneNode(true) as Document).parse();
    } catch {
      readable = null;
    }
    const container = document.createElement("main");
    let title = readable?.title?.trim() || document.title.trim() || undefined;

    if (readable?.content) {
      // bearer:disable javascript_lang_dangerous_insert_html
      container.innerHTML = readable.content;
    } else {
      const fallback =
        document.querySelector("main") ??
        document.querySelector("article") ??
        document.body;
      if (fallback) container.append(...Array.from(fallback.childNodes));
      title = document.title.trim() || undefined;
    }

    sanitizeContent(container, url);
    return {
      content: createMarkdown(container),
      ...(title ? { title } : {}),
    };
  } finally {
    dom.window.close();
  }
}

function utf8Prefix(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const bytes = textEncoder.encode(value);
  if (bytes.length <= maxBytes) return value;

  let end = maxBytes;
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return utf8Decoder.decode(bytes.subarray(0, end));
}

function appendNotes(content: string, notes: readonly string[]): string {
  if (notes.length === 0) return content;
  return `${content ? `${content}\n\n` : ""}${notes.join("\n")}`;
}

function capContent(
  content: string,
  inputTruncated: boolean,
): { content: string; truncated: boolean } {
  const inputNotes = inputTruncated ? [INPUT_TRUNCATION_NOTE] : [];
  const withoutOutputTruncation = appendNotes(content, inputNotes);
  if (textEncoder.encode(withoutOutputTruncation).length <= MAX_CONTENT_BYTES) {
    return {
      content: withoutOutputTruncation,
      truncated: inputTruncated,
    };
  }

  const notes = inputTruncated
    ? [INPUT_TRUNCATION_NOTE, OUTPUT_TRUNCATION_NOTE]
    : [OUTPUT_TRUNCATION_NOTE];
  const suffix = appendNotes("", notes);
  const separator = content ? "\n\n" : "";
  const reservedBytes = textEncoder.encode(`${separator}${suffix}`).length;
  const prefix = utf8Prefix(content, MAX_CONTENT_BYTES - reservedBytes);

  return {
    content: `${prefix}${prefix ? "\n\n" : ""}${suffix}`,
    truncated: true,
  };
}

export function extractPage(input: ExtractPageInput): PageResult {
  const { mediaType, charset } = parseContentType(input.contentType);
  const isJson =
    mediaType === "application/json" ||
    (mediaType.startsWith("application/") && mediaType.endsWith("+json"));
  const isText = mediaType.startsWith("text/");
  const isHtml =
    mediaType === "text/html" || mediaType === "application/xhtml+xml";

  if (!isText && !isJson && !isHtml) unsupportedContent();

  const decoded = decodeBody(input.body, charset);
  const extracted = isHtml
    ? extractHtml(decoded, input.url, mediaType)
    : { content: decoded, title: undefined };
  const capped = capContent(extracted.content, input.inputTruncated);

  return {
    url: input.url,
    ...(extracted.title ? { title: extracted.title } : {}),
    contentType: mediaType,
    content: capped.content,
    truncated: capped.truncated,
  };
}
