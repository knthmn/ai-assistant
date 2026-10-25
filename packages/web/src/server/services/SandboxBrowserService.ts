import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

import type { BrowserStatusDto } from "@/definitions/browser.defn";
import type { Cradle } from "@/server/cradle";
import {
  KASMVNC_SOCKET_PATH,
  KASMVNC_VIEWER_USER,
  BROWSER_VIEWER_CLOSED,
  readViewerSecret,
} from "@/server/sandbox/browserDesktop";
import type { IngressEndpoint } from "@/server/sandbox/driver";
import { viewerClientDirectory } from "@/server/sandbox/images";

const PROBE_TIMEOUT_MS = 2_000;
const PROBE_GRACE_MS = 15_000;
const KASMVNC_AUTH_CHALLENGE = 'Basic realm="Websockify"';

type ViewerTarget = { url: string; headers: Record<string, string> };

type BrowserState = {
  viewers: number;
  lastSeen?: { origin: string; at: number };
  secret?: { origin: string; value: string } | undefined;
};

declare global {
  var sandboxBrowserStates: WeakMap<object, BrowserState> | undefined;
}

function stateOf(sandbox: object): BrowserState {
  globalThis.sandboxBrowserStates ??= new WeakMap();
  let state = globalThis.sandboxBrowserStates.get(sandbox);
  if (state === undefined) {
    state = { viewers: 0 };
    globalThis.sandboxBrowserStates.set(sandbox, state);
  }
  return state;
}

function basicAuthorization(secret: string): string {
  return `Basic ${Buffer.from(`${KASMVNC_VIEWER_USER}:${secret}`).toString("base64")}`;
}

function ingressOrigin(ingress: IngressEndpoint): string {
  return `http://${ingress.host}:${String(ingress.port)}`;
}

async function probe(
  origin: string,
  authorization?: string,
): Promise<"running" | "locked" | "unreachable"> {
  try {
    const response = await fetch(origin, {
      headers: authorization === undefined ? {} : { authorization },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: "manual",
    });
    await response.body?.cancel();
    if (
      response.status === 401 &&
      response.headers.get("www-authenticate") === KASMVNC_AUTH_CHALLENGE
    ) {
      return "locked";
    }
    return response.headers.get("server")?.startsWith("KasmVNC")
      ? "running"
      : "unreachable";
  } catch {
    return "unreachable";
  }
}

export class SandboxBrowserService {
  constructor(private deps: Pick<Cradle, "sandbox" | "logger">) {}

  public async status(): Promise<BrowserStatusDto> {
    const { sandbox } = this.deps;
    const ingress = sandbox.running()?.ingress;
    if (ingress === undefined) {
      return { running: false };
    }
    const state = stateOf(sandbox);
    const origin = ingressOrigin(ingress);
    const cached =
      state.secret?.origin === origin ? state.secret.value : undefined;
    let result = await probe(
      origin,
      cached === undefined ? undefined : basicAuthorization(cached),
    );
    if (result === "locked") {
      const target = await this.viewerTarget();
      result =
        target === undefined
          ? "unreachable"
          : await probe(origin, target.headers["authorization"]);
    }
    const now = Date.now();
    if (result === "running") {
      state.lastSeen = { origin, at: now };
      return { running: true };
    }
    return {
      running:
        state.viewers > 0 ||
        (state.lastSeen?.origin === origin &&
          now - state.lastSeen.at < PROBE_GRACE_MS),
    };
  }

  public isAvailable(): boolean {
    return this.deps.sandbox.running()?.ingress !== undefined;
  }

  public async viewerTarget(): Promise<ViewerTarget | undefined> {
    const running = this.deps.sandbox.running();
    if (running?.ingress === undefined) {
      return undefined;
    }
    const state = stateOf(this.deps.sandbox);
    const origin = ingressOrigin(running.ingress);
    const secret = await readViewerSecret(running);
    state.secret = secret === undefined ? undefined : { origin, value: secret };
    if (secret === undefined) {
      return undefined;
    }
    return {
      url: `${origin.replace(/^http/, "ws")}${KASMVNC_SOCKET_PATH}`,
      headers: { origin, authorization: basicAuthorization(secret) },
    };
  }

  public openViewer(onStop: () => void): () => void {
    const { sandbox } = this.deps;
    const releaseAwake = sandbox.holdForViewer();
    let stopped = false;
    const unsubscribe = sandbox.onStop(() => {
      stopped = true;
      onStop();
    });
    const state = stateOf(sandbox);
    state.viewers++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      unsubscribe();
      state.viewers--;
      if (state.viewers === 0 && !stopped) {
        this.#notifyViewerClosed();
      }
      releaseAwake();
    };
  }

  public async clientFile(path: string): Promise<string | undefined> {
    const running = this.deps.sandbox.running();
    if (running === undefined) {
      return undefined;
    }
    const segments = path.split("/").filter((segment) => segment !== "");
    if (
      segments.some(
        (segment) =>
          segment === "." ||
          segment === ".." ||
          segment.includes("\\") ||
          segment.includes("\0"),
      )
    ) {
      return undefined;
    }
    try {
      const root = await realpath(viewerClientDirectory(running.imageDir));
      const file = await realpath(
        join(root, ...(segments.length === 0 ? ["index.html"] : segments)),
      );
      const inside = relative(root, file);
      if (
        inside === "" ||
        inside.startsWith(`..${sep}`) ||
        inside === ".." ||
        isAbsolute(inside)
      ) {
        return undefined;
      }
      return (await lstat(file)).isFile() ? file : undefined;
    } catch {
      return undefined;
    }
  }

  #notifyViewerClosed() {
    const running = this.deps.sandbox.running();
    if (running === undefined) return;
    running.exec(BROWSER_VIEWER_CLOSED).catch((error: unknown) => {
      this.deps.logger.warn(
        { err: error },
        "Could not tell the browser that the viewer closed",
      );
    });
  }
}
