import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { type ReadState, useUnreadDivider } from "./useUnreadDivider";

function renderDivider(read: ReadState | undefined, open = true) {
  return renderHook(
    (props: { read: ReadState | undefined; open: boolean }) =>
      useUnreadDivider(props.read, props.open),
    { initialProps: { read, open } },
  );
}

describe("useUnreadDivider", () => {
  it("keeps the read point from when the pane opened", () => {
    const { result, rerender } = renderDivider({
      unread: true,
      readUpToId: "a",
    });
    expect(result.current.unreadAfter).toBe("a");

    rerender({ read: { unread: false, readUpToId: "c" }, open: true });

    expect(result.current.unreadAfter).toBe("a");
  });

  it("waits until the read point is known", () => {
    const { result, rerender } = renderDivider(undefined);
    expect(result.current.unreadAfter).toBeUndefined();

    rerender({ read: { unread: true, readUpToId: null }, open: true });
    expect(result.current.unreadAfter).toBeNull();
  });

  it("shows no divider when nothing was unread at open", () => {
    const { result, rerender } = renderDivider({
      unread: false,
      readUpToId: "a",
    });

    rerender({ read: { unread: true, readUpToId: "a" }, open: true });

    expect(result.current.unreadAfter).toBeUndefined();
  });

  it("drops the divider after a send", () => {
    const { result, rerender } = renderDivider({
      unread: true,
      readUpToId: "a",
    });

    act(() => {
      result.current.clear();
    });
    rerender({ read: { unread: true, readUpToId: "a" }, open: true });

    expect(result.current.unreadAfter).toBeUndefined();
  });

  it("takes a new read point when the pane opens again", () => {
    const { result, rerender } = renderDivider({
      unread: true,
      readUpToId: "a",
    });

    rerender({ read: { unread: true, readUpToId: "b" }, open: false });
    expect(result.current.unreadAfter).toBeUndefined();
    rerender({ read: { unread: true, readUpToId: "b" }, open: true });

    expect(result.current.unreadAfter).toBe("b");
  });
});
