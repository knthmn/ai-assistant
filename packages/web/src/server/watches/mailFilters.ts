import { err, ok, type Result } from "neverthrow";

import type { MailFilters, WatchFolder } from "@/definitions/watch.defn";
import type { MailSummary } from "@/server/database/watch.schema";

const LABEL = "[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]*[\\p{L}\\p{N}])?";
const DOMAIN = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`, "u");
const ADDRESS_START = /^[^\s@<>(),;:"]+$/u;

export function normalizeSender(value: string): Result<string, string> {
  const text = value.trim().toLowerCase();
  const at = text.lastIndexOf("@");
  const domain = text.slice(at + 1);
  if (
    !DOMAIN.test(domain) ||
    (at > 0 && !ADDRESS_START.test(text.slice(0, at)))
  )
    return err(
      `"${value}" is not an email address or a domain such as example.com.`,
    );
  return ok(at > 0 ? text : domain);
}

export function normalizePhrase(value: string): string {
  return value.normalize("NFC").replaceAll(/\s+/gu, " ").trim().toLowerCase();
}

function splitAddresses(header: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted: string | undefined;
  let comment = 0;
  let angle = false;
  for (let i = 0; i < header.length; i++) {
    const char = header.charAt(i);
    if (quoted !== undefined) {
      if (char === "\\") quoted += header.charAt(++i);
      else if (char !== '"') quoted += char;
      else {
        if (header.charAt(i + 1) === "@") {
          if (/[<>]/u.test(quoted)) return [];
          current += quoted;
        }
        quoted = undefined;
      }
    } else if (comment > 0 && char === "\\") i++;
    else if (comment > 0) {
      if (char === "(") comment++;
      if (char === ")") comment--;
    } else if (char === '"') quoted = "";
    else if (char === "(") comment++;
    else if (!angle && char === ":") current = "";
    else if (!angle && [",", ";"].includes(char)) {
      parts.push(current);
      current = "";
    } else {
      if (char === "<") angle = true;
      if (char === ">") angle = false;
      current += char;
    }
  }
  return [...parts, current];
}

function mailbox(text: string): string {
  const start = text.lastIndexOf("<");
  const end = text.indexOf(">", start);
  const address =
    start < 0 ? text : text.slice(start + 1, end < 0 ? undefined : end);
  const at = address.lastIndexOf("@");
  const trimmed =
    at < 0
      ? address.trim()
      : `${address.slice(0, at).trim()}@${address.slice(at + 1).trim()}`;
  return trimmed.toLowerCase();
}

export function addresses(header: string): string[] {
  return splitAddresses(header).map(mailbox).filter(Boolean);
}

function matchesSender(address: string, filter: string): boolean {
  if (address.lastIndexOf("@") < 1) return false;
  if (filter.includes("@")) return address === filter;
  const domain = address.slice(address.lastIndexOf("@") + 1);
  return domain === filter || domain.endsWith(`.${filter}`);
}

function containsPhrase(subject: string, phrase: string): boolean {
  const word = /[\p{L}\p{M}\p{N}]/u;
  for (
    let i = subject.indexOf(phrase);
    i >= 0;
    i = subject.indexOf(phrase, i + 1)
  ) {
    if (word.test(phrase.charAt(0)) && word.test(subject.charAt(i - 1)))
      continue;
    if (
      word.test(phrase.charAt(phrase.length - 1)) &&
      word.test(subject.charAt(i + phrase.length))
    )
      continue;
    return true;
  }
  return false;
}

export function matchesMail(
  filters: Omit<MailFilters, "folders">,
  mail: Pick<MailSummary, "from" | "to" | "cc" | "subject">,
): boolean {
  const from = addresses(mail.from);
  const to = [...addresses(mail.to), ...addresses(mail.cc)];
  const subject = normalizePhrase(mail.subject);
  return (
    (!filters.from.length ||
      from.some((address) =>
        filters.from.some((f) => matchesSender(address, f)),
      )) &&
    (!filters.to.length ||
      to.some((address) =>
        filters.to.some((f) => matchesSender(address, f)),
      )) &&
    (!filters.subject.length ||
      filters.subject.some((phrase) =>
        containsPhrase(subject, normalizePhrase(phrase)),
      ))
  );
}

const HEADER_MAX_LENGTH = 1000;
export function shorten(mail: MailSummary, folder: WatchFolder): MailSummary {
  const cut = (text: string) => {
    const line = text.replaceAll(/\s+/gu, " ").trim();
    return line.length > HEADER_MAX_LENGTH
      ? `${line.slice(0, HEADER_MAX_LENGTH)}…`
      : line;
  };
  return {
    ...mail,
    folder: cut(folder.name),
    spam: folder.kind === "spam",
    from: cut(mail.from),
    to: cut(mail.to),
    cc: cut(mail.cc),
    subject: cut(mail.subject),
    preview: cut(mail.preview),
  };
}
