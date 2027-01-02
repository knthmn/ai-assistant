import { QueryClient } from "@tanstack/react-query";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  keepAuthStatus,
  loadAuthStatus,
  ServerUnreachableError,
} from "@/lib/authStatus";

const mocks = vi.hoisted(() => ({ status: vi.fn() }));

vi.mock("@/lib/orpc", () => ({
  client: { auth: { status: mocks.status } },
  orpc: { auth: { status: { queryKey: () => ["auth", "status"] } } },
}));

const signedIn = { signedIn: true, accountId: "account", uiBuild: "build" };

describe("loadAuthStatus", () => {
  beforeEach(() => {
    mocks.status.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns what the server says", async () => {
    const signedOut = { signedIn: false, accountId: null, uiBuild: "build" };
    mocks.status.mockResolvedValue(signedOut);

    await expect(loadAuthStatus(new QueryClient())).resolves.toEqual(signedOut);
  });

  it("reports a server without an answer as unreachable, not signed out", async () => {
    mocks.status.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(loadAuthStatus(new QueryClient())).rejects.toBeInstanceOf(
      ServerUnreachableError,
    );
  });

  it("keeps the known status of an open app when the connection drops later", async () => {
    vi.useFakeTimers();
    const queryClient = new QueryClient();
    keepAuthStatus(queryClient);
    queryClient.setQueryData(["auth", "status"], signedIn);
    mocks.status.mockRejectedValue(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);

    await expect(loadAuthStatus(queryClient)).resolves.toEqual(signedIn);
    expect(mocks.status).toHaveBeenCalledTimes(1);
  });
});
