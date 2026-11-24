import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import type { Hooks } from "crossws";
import nodeWebSocketAdapter from "crossws/adapters/node";

import type { Cradle } from "@/server/cradle";
import type { ExecResult } from "@/server/sandbox/driver";
import { SandboxUnavailableError } from "@/server/sandbox/Sandbox";

type FakeBrowserSandbox = Cradle["sandbox"] & {
  start(imageDir: string): void;
  stop(): void;
  holds: number;
  viewers: number;
  awakeUntilValue: Date | undefined;
  commands: string[][];
  viewerSecret: string | undefined;
};

export function createFakeBrowserSandbox(
  ingress: () => { host: string; port: number } | undefined,
): FakeBrowserSandbox {
  let imageDir: string | undefined;
  const stopListeners = new Set<() => void>();
  const sandbox: FakeBrowserSandbox = {
    holds: 0,
    viewers: 0,
    awakeUntilValue: undefined,
    commands: [],
    // bearer:disable javascript_lang_hardcoded_secret
    viewerSecret: "fakeviewersecret0123",
    ensureRunning() {
      return imageDir === undefined
        ? Promise.reject(new SandboxUnavailableError("it is not started"))
        : Promise.resolve({
            host: "127.0.0.1",
            port: 22,
            user: "root",
            identityFile: "/dev/null",
          });
    },
    hold() {
      sandbox.holds++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        sandbox.holds--;
      };
    },
    holdForViewer() {
      sandbox.viewers++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        sandbox.viewers--;
      };
    },
    awakeUntil: () => sandbox.awakeUntilValue,
    keepAwakeUntil(until) {
      sandbox.awakeUntilValue = until;
    },
    close: () => Promise.resolve(),
    onStop(listener) {
      stopListeners.add(listener);
      return () => stopListeners.delete(listener);
    },
    onRecovered: () => () => undefined,
    viewerOpen: () => sandbox.viewers > 0,
    running() {
      if (imageDir === undefined) return undefined;
      return {
        ingress: ingress(),
        imageDir,
        exec: (command): Promise<ExecResult> => {
          sandbox.commands.push([...command]);
          if (command.includes("viewer-secret")) {
            return Promise.resolve(
              sandbox.viewerSecret === undefined
                ? { exitCode: 3, stdout: "", stderr: "" }
                : {
                    exitCode: 0,
                    stdout: `${sandbox.viewerSecret}\n`,
                    stderr: "",
                  },
            );
          }
          return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
        },
      };
    },
    start(dir) {
      imageDir = dir;
    },
    stop() {
      for (const listener of stopListeners) listener();
      imageDir = undefined;
      sandbox.awakeUntilValue = undefined;
    },
  };
  return sandbox;
}

export async function listen(
  server: Server,
): Promise<{ host: string; port: number }> {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  return { host: "127.0.0.1", port: address.port };
}

export function webSocketServer(
  hooks: Partial<Hooks>,
  onRequest: Parameters<typeof createServer>[1] = (_request, response) => {
    response.statusCode = 404;
    response.end();
  },
): Server {
  const adapter = nodeWebSocketAdapter({ hooks });
  const server = createServer(onRequest);
  server.on("upgrade", (request, socket, head) => {
    void adapter.handleUpgrade(request, socket, head);
  });
  return server;
}
