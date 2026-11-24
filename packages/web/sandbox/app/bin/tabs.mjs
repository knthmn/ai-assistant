import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const [port, sessionDir, lastUsedFile] = process.argv.slice(2);
const EMPTY_URLS = new Set([
  "about:blank",
  "chrome://newtab/",
  "chrome://new-tab-page/",
  "chrome://new-tab-page-third-party/",
]);

function lastUsedMs() {
  try {
    return Math.round(statSync(lastUsedFile).mtimeMs);
  } catch {
    return null;
  }
}

/** @typedef {{ id?: unknown; type?: unknown; title?: unknown; url?: unknown }} Target */

function sessionsByTarget() {
  /** @type {Map<string, string>} */
  const sessions = new Map();
  /** @type {string[]} */
  let names;
  try {
    names = readdirSync(sessionDir);
  } catch {
    return sessions;
  }
  for (const name of names) {
    if (!name.endsWith(".target")) continue;
    try {
      const { targetId } = /** @type {{ targetId?: unknown }} */ (
        JSON.parse(readFileSync(join(sessionDir, name), "utf8"))
      );
      if (typeof targetId === "string") {
        sessions.set(targetId, name.slice(0, -".target".length));
      }
    } catch {
      continue;
    }
  }
  return sessions;
}

const TABS_MAX = 50;
const TEXT_MAX = 200;

/** @type {Target[]} */
let targets;
try {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(5_000),
  });
  const list = /** @type {unknown} */ (await response.json());
  if (!Array.isArray(list)) throw new Error("unexpected target list");
  targets = /** @type {Target[]} */ (list);
} catch (error) {
  process.stderr.write(`Could not list the browser tabs: ${String(error)}\n`);
  process.exit(1);
}
const sessions = sessionsByTarget();
const tabs = targets
  .filter(
    (target) =>
      target.type === "page" &&
      typeof target.url === "string" &&
      !EMPTY_URLS.has(target.url),
  )
  .slice(0, TABS_MAX)
  .map((target) => ({
    session:
      (typeof target.id === "string"
        ? sessions.get(target.id)
        : undefined
      )?.slice(0, TEXT_MAX) ?? null,
    title:
      typeof target.title === "string" ? target.title.slice(0, TEXT_MAX) : "",
    url: typeof target.url === "string" ? target.url.slice(0, TEXT_MAX) : "",
  }));
process.stdout.write(`${JSON.stringify({ tabs, lastUsedMs: lastUsedMs() })}\n`);
