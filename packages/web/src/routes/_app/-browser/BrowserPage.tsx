import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  BROWSER_STATUS_POLL_MS,
  VIEWER_PATH_PREFIX,
  VIEWER_SOCKET_PATH,
} from "@/definitions/browser.defn";
import { client } from "@/lib/orpc";

const VIEWER_URL = `${VIEWER_PATH_PREFIX}index.html?${new URLSearchParams({
  path: VIEWER_SOCKET_PATH.slice(1),
  autoconnect: "1",
  reconnect: "1",
  reconnect_delay: "3000",
  resize: "scale",
  show_control_bar: "1",
  clipboard_seamless: "0",
  clipboard_up: "1",
  clipboard_down: "1",
  idle_disconnect: "15",
}).toString()}`;

export function BrowserPage() {
  const { t } = useLingui();
  const status = useQuery({
    queryKey: ["browser", "status"],
    queryFn: () => client.browser.status(),
    refetchInterval: BROWSER_STATUS_POLL_MS,
  });
  const running = status.data?.running === true;
  const [shown, setShown] = useState(false);
  const [idle, setIdle] = useState(false);
  const [viewerKey, setViewerKey] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  if (!running && (shown || idle)) {
    setShown(false);
    setIdle(false);
  }

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const data: unknown = event.data;
      if (
        event.origin === window.location.origin &&
        event.source === frame.current?.contentWindow &&
        typeof data === "object" &&
        data !== null &&
        "action" in data
      ) {
        if (data.action === "idle_session_timeout") {
          setIdle(true);
        } else if (data.action === "togglenav") {
          heading.current?.focus();
        } else if (data.action === "fullscreen") {
          if (document.fullscreenElement === frame.current) {
            void document.exitFullscreen().catch(() => undefined);
          } else {
            void frame.current?.requestFullscreen().catch(() => undefined);
          }
        }
      }
    }
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, []);

  useEffect(() => {
    if ((!shown || idle) && document.activeElement === document.body) {
      heading.current?.focus();
    }
  }, [shown, idle]);

  function showViewer() {
    setIdle(false);
    setViewerKey((key) => key + 1);
    setShown(true);
  }

  let statusText: string;
  if (running) {
    statusText = shown
      ? t`The browser is running.`
      : t`The browser is running. Show it to watch or use it.`;
  } else if (status.data === undefined && !status.isError) {
    statusText = t`Checking the browser…`;
  } else if (status.data === undefined) {
    statusText = t`Could not check the browser. Trying again…`;
  } else {
    statusText = t`The browser is not running. It starts when the assistant uses it. Ask the assistant in the chat if you need it.`;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-1 border-b px-4 py-3">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-xl font-semibold outline-none"
        >
          <Trans>Browser</Trans>
        </h1>
        {shown && !idle && (
          <p className="text-sm text-muted-foreground">
            <Trans>
              While the browser has focus, it receives all keys. To leave it,
              press Ctrl+Shift+1, or click or tap outside it.
            </Trans>
          </p>
        )}
      </div>
      <p
        role="status"
        className={
          shown && !idle
            ? "sr-only"
            : "px-4 pt-6 text-center text-muted-foreground"
        }
      >
        {idle
          ? t`The browser view closed after a time without use.`
          : statusText}
      </p>
      {running && (!shown || idle) && (
        <div className="flex justify-center p-4">
          <Button type="button" onClick={showViewer}>
            {idle ? <Trans>Reconnect</Trans> : <Trans>Show the browser</Trans>}
          </Button>
        </div>
      )}
      {shown && !idle && (
        <iframe
          key={viewerKey}
          ref={frame}
          title={t`The assistant’s browser`}
          src={VIEWER_URL}
          sandbox="allow-scripts allow-same-origin"
          allow="fullscreen"
          className="min-h-0 w-full flex-1 border-0 bg-black"
        />
      )}
    </div>
  );
}
