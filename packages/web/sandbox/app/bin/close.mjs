const port = process.argv[2];
const response = await fetch(`http://127.0.0.1:${port}/json/version`);
const version = /** @type {{ webSocketDebuggerUrl: string }} */ (
  await response.json()
);
const socket = new WebSocket(version.webSocketDebuggerUrl);
const timer = setTimeout(() => process.exit(1), 10_000);
socket.addEventListener("open", () => {
  socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
});
socket.addEventListener("close", () => {
  clearTimeout(timer);
  process.exit(0);
});
socket.addEventListener("error", () => {
  clearTimeout(timer);
  process.exit(1);
});
