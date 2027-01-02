const APP_TITLE = "AI Assistant";

const UI = null;
const UI_CACHE_PREFIX = "ui-";
const UI_PAGE = "/";
const DOWNLOADS_AT_ONCE = 6;
const SERVER_PATHS = ["/api/", "/oauth/", "/.well-known/"];

let uiDownload;

function saveUi() {
  uiDownload ??= downloadUi().finally(() => {
    uiDownload = undefined;
  });
  return uiDownload;
}

async function downloadUi() {
  const cache = await caches.open(UI_CACHE_PREFIX + UI.build);
  if (await cache.match(UI_PAGE)) return;
  const remaining = [...UI.files];
  await Promise.all(
    Array.from({ length: DOWNLOADS_AT_ONCE }, async () => {
      for (let file = remaining.pop(); file; file = remaining.pop()) {
        if (await cache.match(file)) continue;
        const response =
          (await caches.match(file, { ignoreVary: true })) ??
          (await fetch(file));
        if (!response.ok) throw new Error(`Could not download ${file}`);
        await cache.put(file, response);
      }
    }),
  );
  const page = await fetch(UI_PAGE, { credentials: "omit", cache: "no-store" });
  if (!page.ok || page.headers.get("X-UI-Build") !== UI.build) {
    throw new Error("The server has another UI build");
  }
  await cache.put(UI_PAGE, page);
}

async function deleteOldUis() {
  const old = (await caches.keys()).filter(
    (name) =>
      name.startsWith(UI_CACHE_PREFIX) && name !== UI_CACHE_PREFIX + UI.build,
  );
  const complete = [];
  for (const name of old) {
    if (await caches.match(UI_PAGE, { cacheName: name })) complete.push(name);
  }
  const previous = complete.at(-1);
  await Promise.all(
    old.filter((name) => name !== previous).map((name) => caches.delete(name)),
  );
}

function isPageLoad(request, pathname) {
  return (
    request.mode === "navigate" &&
    request.destination === "document" &&
    !SERVER_PATHS.some((path) => pathname.startsWith(path)) &&
    !pathname.split("/").at(-1).includes(".")
  );
}

async function savedPage(request) {
  const cache = await caches.open(UI_CACHE_PREFIX + UI.build);
  return (await cache.match(UI_PAGE)) ?? fetch(request);
}

async function savedFile(request) {
  return (await caches.match(request, { ignoreVary: true })) ?? fetch(request);
}

self.addEventListener("install", (event) => {
  if (UI === null || !self.registration.active) return;
  event.waitUntil(saveUi());
});

self.addEventListener("activate", (event) => {
  if (UI === null) return;
  event.waitUntil(deleteOldUis());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "useUi") self.skipWaiting();
  if (event.data?.type === "saveUi" && UI !== null) {
    event.waitUntil(saveUi().catch(() => undefined));
  }
});

self.addEventListener("fetch", (event) => {
  if (UI === null || event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(savedFile(event.request));
  } else if (isPageLoad(event.request, url.pathname)) {
    event.respondWith(savedPage(event.request));
  }
});

function readPayload(data) {
  try {
    const payload = data?.json();
    if (typeof payload?.title === "string") return payload;
  } catch {}
  return { title: APP_TITLE, body: "", tag: "", url: "/", silent: false };
}

self.addEventListener("push", (event) => {
  const payload = readPayload(event.data);
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag || undefined,
      icon: "/icon-192.png",
      silent: payload.silent === true,
      data: { url: payload.url },
    }),
  );
});

const NON_APP_PATHS = ["/api/", "/oauth/", "/login", "/setup"];

function isAppPage(client) {
  const path = new URL(client.url).pathname;
  return !NON_APP_PATHS.some((prefix) => path.startsWith(prefix));
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? "/";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        const client = clients.find(isAppPage);
        if (client) {
          client.postMessage({ type: "openMessage", url });
          return client.focus();
        }
        return self.clients.openWindow(url);
      }),
  );
});
