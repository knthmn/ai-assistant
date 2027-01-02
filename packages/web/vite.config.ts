import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";

import { getConfig } from "@lingui/conf";
import { lingui, linguiTransformerBabelPreset } from "@lingui/vite-plugin";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import type { Hooks } from "crossws";
import nodeWebSocketAdapter, { type NodeAdapter } from "crossws/adapters/node";
import { nitro } from "nitro/vite";
import { imagetools } from "vite-imagetools";
import { defineConfig, lazyPlugins, type Plugin } from "vite-plus";

import {
  MAX_VIEWER_MESSAGE_BYTES,
  VIEWER_SOCKET_PATH,
} from "./src/definitions/browser.defn";

const packageDir = fileURLToPath(new URL(".", import.meta.url));
const linguiConfig = getConfig({ cwd: packageDir });
const linguiPlugins = () => [
  lingui({ cwd: packageDir }),
  babel({
    cwd: packageDir,
    presets: [
      linguiTransformerBabelPreset({ linguiConfig }, { cwd: packageDir }),
    ],
  }),
];

const uiBuild =
  process.env["NODE_ENV"] === "production" ? randomUUID() : "development";

function serviceWorker(): Plugin {
  const readSource = () =>
    readFile(join(packageDir, "src/serviceWorker/sw.js"), "utf8");
  return {
    name: "service-worker",
    applyToEnvironment: (environment) => environment.name === "client",
    configureServer(server) {
      server.middlewares.use("/sw.js", (_request, response, next) => {
        readSource().then((source) => {
          response.setHeader("Content-Type", "text/javascript");
          response.setHeader("Cache-Control", "no-store");
          response.end(source);
        }, next);
      });
    },
    async generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((file) => file.startsWith("assets/") && !file.endsWith(".map"))
        .map((file) => `/${file}`);
      const ui = JSON.stringify({ build: uiBuild, files });
      const source = await readSource();
      const placeholder = "const UI = null;";
      if (!source.includes(placeholder)) {
        throw new Error("The service worker has no place for the UI files");
      }
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: source.replace(placeholder, () => `const UI = ${ui};`),
      });
    },
  };
}

function devViewerSocket(): Plugin {
  return {
    name: "dev-viewer-socket",
    apply: "serve",
    configureServer(server) {
      let adapter: NodeAdapter | undefined;
      server.httpServer?.on(
        "upgrade",
        (request: IncomingMessage, socket: Duplex, head: Buffer) => {
          const { pathname } = new URL(request.url ?? "/", "http://localhost");
          if (pathname !== VIEWER_SOCKET_PATH) return;
          void (async () => {
            const { viewerSocketHooks } = (await server.ssrLoadModule(
              "/src/server/browser/viewerSocketHooks.ts",
            )) as { viewerSocketHooks: Partial<Hooks> };
            adapter ??= nodeWebSocketAdapter({
              hooks: viewerSocketHooks,
              serverOptions: { maxPayload: MAX_VIEWER_MESSAGE_BYTES },
            });
            await adapter.handleUpgrade(request, socket, head);
          })().catch((error: unknown) => {
            server.config.logger.error(
              `Could not open the browser viewer socket: ${String(error)}`,
            );
            socket.destroy();
          });
        },
      );
    },
  };
}

export default defineConfig({
  test: {
    projects: [
      {
        // Use only the test plugins, not the app plugins (TanStack Start, devtools, Nitro, Tailwind).
        extends: false,
        plugins: lazyPlugins(() => [react(), ...linguiPlugins()]) ?? [],
        resolve: { tsconfigPaths: true },
        test: {
          include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
          globalSetup: ["./src/server/testGlobalSetup.ts"],
          testTimeout: 20000,
          environment: "jsdom",
        },
      },
    ],
  },
  define: {
    "import.meta.env.VITE_UI_BUILD": JSON.stringify(uiBuild),
  },
  server: {
    port: 3000,
    strictPort: true,
  },
  plugins:
    lazyPlugins(() => [
      devtools(),
      devViewerSocket(),
      serviceWorker(),
      tailwindcss(),
      tanstackStart(),
      react(),
      ...linguiPlugins(),
      process.env["NODE_ENV"] === "production" ? nitro() : undefined,
      imagetools({
        defaultDirectives: (url: URL) => {
          if (url.searchParams.get("as") === "srcset") {
            return new URLSearchParams({
              width: "640;750;828;1080;1200;1920;2048;3840;4096",
              format: "webp",
              ...Object.fromEntries(url.searchParams.entries()),
            });
          }
          return new URLSearchParams();
        },
      }),
    ]) ?? [],
  nitro: {
    preset: process.env["NITRO_PRESET"] ?? "node-server",
    plugins: ["./src/server/boot.ts"],
    features: { websocket: true },
    routeRules: { "/sw.js": { headers: { "Cache-Control": "no-store" } } },
    routes: {
      [VIEWER_SOCKET_PATH]: "./src/server/browser/viewerSocket.nitro.ts",
    },
    traceDeps: [
      "@simplewebauthn/server",
      "@earendil-works/gondolin",
      "@earendil-works/pi-env*",
      "@silvia-odwyer/photon",
      "jsdom",
      "quickjs-wasi*",
    ],
  },
  resolve: { tsconfigPaths: true },
});
