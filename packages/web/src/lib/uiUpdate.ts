import { isNativeApp } from "@/lib/nativeApp";
import { UI_BUILD } from "@/lib/uiBuild";

const RELOADED_FOR_KEY = "ui-reloaded-for";
const INTERACTIONS = ["pointerdown", "keydown", "drop", "paste"] as const;

let started = false;
let keepPage = false;
let updatingTo: string | undefined;

export function keepThisPage() {
  keepPage = true;
}

export function startUiCache() {
  if (!("serviceWorker" in navigator)) return;
  void saveUi().catch(() => undefined);
  if (isNativeApp()) {
    void navigator.storage.persist().catch(() => undefined);
  }
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register("/sw.js");
}

export function followServerUi(serverBuild: string) {
  if (!started) {
    started = true;
    keepPageOnceUsed();
  } else if (serverBuild !== updatingTo) {
    keepPage = true;
  }
  if (
    serverBuild === UI_BUILD ||
    serverBuild === updatingTo ||
    !("serviceWorker" in navigator) ||
    navigator.serviceWorker.controller === null
  ) {
    return;
  }
  updatingTo = serverBuild;
  void updateUi(serverBuild).catch(() => {
    updatingTo = undefined;
  });
}

function keepPageOnceUsed() {
  for (const name of INTERACTIONS) {
    window.addEventListener(name, keepThisPage, {
      capture: true,
      once: true,
      passive: true,
    });
  }
}

async function saveUi() {
  await registerServiceWorker();
  const registration = await navigator.serviceWorker.ready;
  registration.active?.postMessage({ type: "saveUi" });
}

async function updateUi(serverBuild: string) {
  const registration = await registerServiceWorker();
  await registration.update();
  const worker = registration.installing ?? registration.waiting;
  if (worker === null) return;
  await reached(worker, "installed");
  if (keepPage || reloadedFor(serverBuild)) return;
  worker.postMessage({ type: "useUi" });
  await reached(worker, "activated");
  if (keepPage) return;
  rememberReload(serverBuild);
  window.location.reload();
}

const STATES: ServiceWorkerState[] = [
  "parsed",
  "installing",
  "installed",
  "activating",
  "activated",
];

function reached(worker: ServiceWorker, state: ServiceWorkerState) {
  return new Promise<void>((resolve, reject) => {
    function check() {
      if (worker.state === "redundant") {
        reject(new Error("The new UI could not be saved"));
      } else if (STATES.indexOf(worker.state) >= STATES.indexOf(state)) {
        resolve();
      } else {
        return;
      }
      worker.removeEventListener("statechange", check);
    }
    worker.addEventListener("statechange", check);
    check();
  });
}

function reloadedFor(serverBuild: string): boolean {
  try {
    return window.sessionStorage.getItem(RELOADED_FOR_KEY) === serverBuild;
  } catch {
    return true;
  }
}

function rememberReload(serverBuild: string) {
  try {
    window.sessionStorage.setItem(RELOADED_FOR_KEY, serverBuild);
  } catch {
    return;
  }
}
