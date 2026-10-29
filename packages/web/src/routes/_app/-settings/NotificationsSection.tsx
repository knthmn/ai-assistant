import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import {
  ItemCard,
  ItemMenu,
  useItemMenu,
  ItemTitle,
} from "@/components/layout/item";
import {
  Actions,
  ItemGroup,
  ItemSubheading,
  PageSection,
} from "@/components/layout/section";
import { LoadState, StatusMessage } from "@/components/layout/status";
import { Button } from "@/components/ui/button";
import { FieldError, FieldHelp, CheckboxField } from "@/components/ui/field";
import { MenuItem } from "@/components/ui/menu";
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
    <PageSection
      title={<Trans>Notifications</Trans>}
      description={
        <Trans>
          Get a notification for each new message from the assistant while the
          chat is not open on any device.
        </Trans>
      }
    >
      {devices.data === undefined || support === undefined ? (
        <LoadState
          failed={devices.isError}
          retrying={devices.isFetching}
          onRetry={() => void devices.refetch()}
          loading={<Trans>Loading notification settings…</Trans>}
          error={<Trans>Could not load the notification settings.</Trans>}
        />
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
            <ItemGroup title={<Trans>Other devices</Trans>}>
              {others.map((device) => (
                <li key={device.id}>
                  <OtherDevice device={device} onRemoved={removal.announce} />
                </li>
              ))}
            </ItemGroup>
          )}
        </>
      )}
    </PageSection>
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
  const headingId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const [busy, setBusy] = useState(false);
  const [pendingContent, setPendingContent] = useState<boolean>();
  const [denied, setDenied] = useState(
    () => support === "supported" && notificationPermission() === "denied",
  );
  const capabilities = useQuery({
    queryKey: ["pushCapabilities"],
    queryFn: () => client.push.capabilities(),
    enabled: support === "native",
  });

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
        toast.error(
          support === "native"
            ? t`Notifications are not allowed for this app.`
            : t`Notifications are not allowed for this site.`,
        );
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
      <FieldHelp>
        <Trans>This browser does not support notifications.</Trans>
      </FieldHelp>
    );
  }
  if (support === "needsHomeScreen") {
    return (
      <FieldHelp>
        <Trans>
          On iPhone and iPad, add the app to the Home Screen with Share, then
          Add to Home Screen. Open it from there, sign in and turn on
          notifications.
        </Trans>
      </FieldHelp>
    );
  }

  if (support === "native" && capabilities.data?.fcm === false) {
    return (
      <FieldHelp>
        <Trans>
          The server has no Firebase credentials, so the app cannot get
          notifications.
        </Trans>
      </FieldHelp>
    );
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <ItemSubheading id={headingId} level={3}>
        <Trans>This device</Trans>
      </ItemSubheading>
      {denied ? (
        <FieldError>
          {support === "native" ? (
            <Trans>
              Notifications are blocked for this app. Allow them in the system
              settings, then try again.
            </Trans>
          ) : (
            <Trans>
              Notifications are blocked for this site. Allow them in the browser
              settings, then try again.
            </Trans>
          )}
        </FieldError>
      ) : null}
      <StatusMessage ref={statusRef}>
        {device === undefined ? (
          <Trans>Notifications are off on this device.</Trans>
        ) : (
          <Trans>Notifications are on for {name}.</Trans>
        )}
      </StatusMessage>
      {device === undefined ? (
        <Actions>
          <Button type="button" isPending={busy} onClick={turnOn}>
            <Trans>Turn on notifications</Trans>
          </Button>
        </Actions>
      ) : (
        <>
          <CheckboxField
            checked={pendingContent ?? device.showContent}
            aria-disabled={busy}
            onCheckedChange={(checked) => {
              setShowContent(device.id, checked);
            }}
            label={<Trans>Show message content in notifications</Trans>}
          />
          <Actions>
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
          </Actions>
        </>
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
  const [confirming, setConfirming] = useState(false);
  const menu = useItemMenu();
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

  const turnedOn = dateFormat.format(device.createdAt);
  const lastSent =
    device.lastSentAt === null ? null : dateFormat.format(device.lastSentAt);

  return (
    <ItemCard labelledBy={headingId} className="gap-2">
      <ItemTitle
        id={headingId}
        level={4}
        menu={
          <>
            <ItemMenu label={t`Actions for ${name}`} control={menu}>
              <MenuItem
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  menu.focusOnClose("none");
                  setConfirming(true);
                }}
              >
                <Trans>Remove device</Trans>
              </MenuItem>
            </ItemMenu>
            <ConfirmDialog
              open={confirming}
              onOpenChange={setConfirming}
              finalFocus={menu.triggerRef}
              title={t`Remove ${name}?`}
              confirmLabel={t`Remove device`}
              onConfirm={() => void remove()}
            >
              <Trans>
                This device gets no more notifications until it turns them on
                again.
              </Trans>
            </ConfirmDialog>
          </>
        }
      >
        {name}
      </ItemTitle>
      <ul className="flex flex-col gap-0.5 text-sm text-muted-foreground">
        <li>
          {lastSent === null ? (
            <Trans>No notifications yet</Trans>
          ) : (
            <Trans>Last notification {lastSent}</Trans>
          )}
        </li>
        <li>
          {device.showContent ? (
            <Trans>Message content shown</Trans>
          ) : (
            <Trans>Message content hidden</Trans>
          )}
        </li>
        <li>
          <Trans>Turned on {turnedOn}</Trans>
        </li>
      </ul>
    </ItemCard>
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
