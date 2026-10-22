import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { PushDeviceDto } from "@/definitions/push.defn";
import { client } from "@/lib/orpc";
import {
  notificationPermission,
  type PushSupport,
  pushSupport,
  subscribeThisDevice,
  unsubscribeThisDevice,
} from "@/lib/push";

import { ConfirmDialog } from "./ConfirmDialog";
import { RemovalStatus, useRemovalStatus } from "./settingsShared";

const devicesQueryKey = ["pushDevices"] as const;

function subscribeNever() {
  return () => undefined;
}

export function NotificationsSection() {
  const support = useSyncExternalStore<PushSupport | undefined>(
    subscribeNever,
    pushSupport,
    () => undefined,
  );
  const devices = useQuery({
    queryKey: devicesQueryKey,
    queryFn: () => client.push.list(),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const removal = useRemovalStatus();

  const current = devices.data?.find((device) => device.current);
  const others = devices.data?.filter((device) => !device.current) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>
            <Trans>Notifications</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            Get a notification for each new message from the assistant while the
            chat is not open on any device.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {devices.data === undefined || support === undefined ? (
          <div role="status" className="flex flex-col items-start gap-3">
            {devices.isError ? (
              <>
                <p className="text-destructive">
                  <Trans>Could not load the notification settings.</Trans>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  isPending={devices.isFetching}
                  onClick={() => void devices.refetch()}
                >
                  <Trans>Try again</Trans>
                </Button>
              </>
            ) : (
              <p className="text-muted-foreground">
                <Trans>Loading notification settings…</Trans>
              </p>
            )}
          </div>
        ) : (
          <>
            <ThisDevice support={support} device={current} />
            <RemovalStatus
              removal={removal.removal}
              statusRef={removal.ref}
              deleted={<Trans>Device removed.</Trans>}
              missing={<Trans>This device was removed in the meantime.</Trans>}
            />
            {others.length > 0 && (
              <section className="flex flex-col gap-3">
                <h3 className="text-base font-semibold">
                  <Trans>Other devices</Trans>
                </h3>
                <ul className="flex flex-col gap-3">
                  {others.map((device) => (
                    <li key={device.id}>
                      <OtherDevice
                        device={device}
                        onRemoved={removal.announce}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ThisDevice({
  support,
  device,
}: {
  support: PushSupport;
  device: PushDeviceDto | undefined;
}) {
  const { t, i18n } = useLingui();
  const deviceName = useDeviceName();
  const queryClient = useQueryClient();
  const contentId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const [busy, setBusy] = useState(false);
  const [pendingContent, setPendingContent] = useState<boolean>();
  const [denied, setDenied] = useState(
    () => support === "supported" && notificationPermission() === "denied",
  );

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: devicesQueryKey,
      exact: true,
    });
  }

  async function run(action: () => Promise<void>, failure: string) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "NOTIFICATION_PERMISSION_DENIED"
      ) {
        setDenied(notificationPermission() === "denied");
        toast.error(t`Notifications are not allowed for this site.`);
      } else {
        toast.error(failure);
      }
    } finally {
      setBusy(false);
    }
  }

  function turnOn() {
    void run(
      async () => {
        await subscribeThisDevice(i18n.locale);
        await refresh();
        statusRef.current?.focus();
      },
      t`Could not turn on notifications. Try again.`,
    );
  }

  function turnOff(id: string) {
    void run(
      async () => {
        try {
          await client.push.delete({ id });
        } catch (error) {
          if (
            !(error instanceof ORPCError) ||
            error.code !== "PUSH_DEVICE_NOT_FOUND"
          ) {
            throw error;
          }
        }
        await unsubscribeThisDevice();
        await refresh();
        statusRef.current?.focus();
      },
      t`Could not turn off notifications. Try again.`,
    );
  }

  function setShowContent(id: string, showContent: boolean) {
    if (busy) return;
    setPendingContent(showContent);
    void run(
      async () => {
        try {
          await client.push.update({ id, showContent });
          await refresh();
        } finally {
          setPendingContent(undefined);
        }
      },
      t`Could not save the setting. Try again.`,
    );
  }

  function sendTest() {
    void run(
      async () => {
        await client.push.test();
        toast.success(t`Test notification sent.`);
      },
      t`Could not send the test notification.`,
    );
  }

  const name = device === undefined ? "" : deviceName(device);

  if (support === "unsupported") {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>This browser does not support notifications.</Trans>
      </p>
    );
  }
  if (support === "needsHomeScreen") {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>
          On iPhone and iPad, add the app to the Home Screen with Share, then
          Add to Home Screen. Open it from there, sign in and turn on
          notifications.
        </Trans>
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">
        <Trans>This device</Trans>
      </h3>
      {denied ? (
        <p className="text-sm text-destructive">
          <Trans>
            Notifications are blocked for this site. Allow them in the browser
            settings, then try again.
          </Trans>
        </p>
      ) : null}
      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        className="text-sm text-muted-foreground outline-none"
      >
        {device === undefined ? (
          <Trans>Notifications are off on this device.</Trans>
        ) : (
          <Trans>Notifications are on for {name}.</Trans>
        )}
      </p>
      {device === undefined ? (
        <div className="flex flex-col items-start gap-2">
          <Button type="button" isPending={busy} onClick={turnOn}>
            <Trans>Turn on notifications</Trans>
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <div className="flex items-center gap-2">
            <input
              id={contentId}
              type="checkbox"
              checked={pendingContent ?? device.showContent}
              aria-disabled={busy}
              onChange={(event) => {
                setShowContent(device.id, event.target.checked);
              }}
              className="size-5"
            />
            <label htmlFor={contentId}>
              <Trans>Show message content in notifications</Trans>
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="outline"
              isPending={busy}
              onClick={sendTest}
            >
              <Trans>Send test notification</Trans>
            </Button>
            <Button
              type="button"
              variant="outline"
              isPending={busy}
              onClick={() => {
                turnOff(device.id);
              }}
            >
              <Trans>Turn off notifications</Trans>
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function OtherDevice({
  device,
  onRemoved,
}: {
  device: PushDeviceDto;
  onRemoved: (removal: "deleted" | "missing") => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const headingId = useId();
  const [busy, setBusy] = useState(false);
  const name = useDeviceName()(device);
  const dateFormat = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  async function remove() {
    if (busy) return;
    setBusy(true);
    try {
      await client.push.delete({ id: device.id });
      await queryClient.invalidateQueries({
        queryKey: devicesQueryKey,
        exact: true,
      });
      onRemoved("deleted");
    } catch (error) {
      if (
        error instanceof ORPCError &&
        error.code === "PUSH_DEVICE_NOT_FOUND"
      ) {
        await queryClient.invalidateQueries({
          queryKey: devicesQueryKey,
          exact: true,
        });
        onRemoved("missing");
        return;
      }
      toast.error(t`Could not remove the device. Try again.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <h4 id={headingId} className="font-semibold">
        {name}
      </h4>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">
          <Trans>Turned on</Trans>
        </dt>
        <dd>{dateFormat.format(device.createdAt)}</dd>
        <dt className="text-muted-foreground">
          <Trans>Last notification</Trans>
        </dt>
        <dd>
          {device.lastSentAt === null ? (
            <Trans>None yet</Trans>
          ) : (
            dateFormat.format(device.lastSentAt)
          )}
        </dd>
        <dt className="text-muted-foreground">
          <Trans>Message content</Trans>
        </dt>
        <dd>
          {device.showContent ? <Trans>Shown</Trans> : <Trans>Hidden</Trans>}
        </dd>
      </dl>
      <div>
        <ConfirmDialog
          trigger={
            <Button
              type="button"
              variant="outline"
              aria-describedby={headingId}
              isPending={busy}
            />
          }
          triggerLabel={t`Remove device`}
          title={t`Remove ${name}?`}
          confirmLabel={t`Remove device`}
          onConfirm={() => void remove()}
        >
          <Trans>
            This device gets no more notifications until it turns them on again.
          </Trans>
        </ConfirmDialog>
      </div>
    </article>
  );
}

function useDeviceName() {
  const { t } = useLingui();
  return (device: PushDeviceDto): string => {
    const { browser, system } = device;
    if (browser !== null && system !== null) return t`${browser} on ${system}`;
    return browser ?? system ?? t`Unknown browser`;
  };
}
