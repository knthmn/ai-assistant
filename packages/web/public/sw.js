const APP_TITLE = "AI Assistant";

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
