import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ChatSummaryDto } from "@/definitions/message.defn";

import { ChatNavIndicator, ChatNavUnreadText } from "./ChatNavIndicator";

function renderIndicator(summary: ChatSummaryDto | undefined) {
  return render(
    <ComponentTestingProvider>
      <ChatNavIndicator summary={summary} />
      <ChatNavUnreadText summary={summary} />
    </ComponentTestingProvider>,
  );
}

describe("ChatNavIndicator", () => {
  it("shows nothing without a summary", () => {
    const { container } = renderIndicator(undefined);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows nothing when everything is read", () => {
    const { container } = renderIndicator({ unread: false });

    expect(container).toBeEmptyDOMElement();
  });

  it("shows unread messages", () => {
    const { container } = renderIndicator({ unread: true });

    expect(screen.getByTestId("chat-nav-unread")).toBeInTheDocument();
    expect(container).toHaveTextContent(", unread messages");
  });
});
