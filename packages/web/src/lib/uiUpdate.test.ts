import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

vi.mock("@/lib/nativeApp", () => ({ isNativeApp: () => false }));

class FakeWorker extends EventTarget {
  state = "installing";
  postMessage = vi.fn(() => {
    this.become("activated");
  });

  become(state: string) {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
}

const reload = vi.fn();
let worker: FakeWorker;
let registration: {
  installing: FakeWorker | null;
  waiting: FakeWorker | null;
  active: null;
  update: () => Promise<void>;
};

async function setup(options: { controlled: boolean } = { controlled: true }) {
  vi.resetModules();
  vi.stubGlobal("navigator", {
    serviceWorker: {
      controller: options.controlled ? {} : null,
      register: () => Promise.resolve(registration),
      ready: Promise.resolve(registration),
    },
  });
  return import("@/lib/uiUpdate");
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("followServerUi", () => {
  beforeEach(() => {
    worker = new FakeWorker();
    registration = {
      installing: worker,
      waiting: null,
      active: null,
      update: vi.fn(() => Promise.resolve()),
    };
    vi.spyOn(window, "location", "get").mockReturnValue({
      reload,
    } as unknown as Location);
  });

  afterEach(() => {
    reload.mockReset();
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reloads once the new UI is saved", async () => {
    const { followServerUi } = await setup();

    followServerUi("new");
    await settle();
    expect(reload).not.toHaveBeenCalled();
    worker.become("installed");
    await settle();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload twice for the same server build", async () => {
    const first = await setup();
    worker.become("installed");
    first.followServerUi("new");
    await settle();
    worker.become("installed");

    const second = await setup();
    second.followServerUi("new");
    await settle();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("stays on the old UI when the download fails", async () => {
    const { followServerUi } = await setup();

    followServerUi("new");
    await settle();
    worker.become("redundant");
    await settle();

    expect(reload).not.toHaveBeenCalled();
  });

  it("does not reload a page that the user started to use", async () => {
    const { followServerUi } = await setup();

    followServerUi("new");
    await settle();
    window.dispatchEvent(new Event("pointerdown"));
    worker.become("installed");
    await settle();

    expect(reload).not.toHaveBeenCalled();
    expect(worker.postMessage).not.toHaveBeenCalledWith({ type: "useUi" });
  });

  it("still reloads after a tap on the retry screen", async () => {
    const { followServerUi, startUiCache } = await setup();
    startUiCache();
    window.dispatchEvent(new Event("pointerdown"));

    followServerUi("new");
    await settle();
    worker.become("installed");
    await settle();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("only saves a UI that the server gets while the page is open", async () => {
    const { UI_BUILD } = await import("@/lib/uiBuild");
    const { followServerUi } = await setup();
    followServerUi(UI_BUILD);

    followServerUi("new");
    await settle();
    worker.become("installed");
    await settle();

    expect(registration.update).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("does nothing for the same build or a page that is not from the cache", async () => {
    const { UI_BUILD } = await import("@/lib/uiBuild");
    (await setup()).followServerUi(UI_BUILD);
    (await setup({ controlled: false })).followServerUi("new");
    await settle();

    expect(registration.update).not.toHaveBeenCalled();
  });
});
