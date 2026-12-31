import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import {
  type ConnectionAccess,
  defaultAccess,
} from "@/definitions/connection.defn";
import {
  googleConfiguration,
  requestPermissions,
} from "@/server/connections/google";
import type { Cradle } from "@/server/cradle";
import { oauthIntegrationTable } from "@/server/database/oauth.schema";
import {
  oauthJsonResponse,
  type RecordedOAuthRequest,
} from "@/server/oauth/fakeOAuthServer";
import {
  seedOAuthAccount,
  seedOAuthIntegration,
} from "@/server/oauth/oauthLifecycleTestUtils";

export const ACCOUNT = "sam@example.com";

type FakeMail = {
  id: string;
  labels: string[];
  from: string;
  to: string;
  cc: string;
  subject: string;
  receivedAt: number;
};
type Change = {
  id: string;
  messagesAdded?: { message: { id: string; labelIds?: string[] } }[];
  labelsRemoved?: { message: { id: string }; labelIds: string[] }[];
  labelsAdded?: {
    message: { id: string; labelIds?: string[] };
    labelIds: string[];
  }[];
};

export class FakeGmail {
  mail = new Map<string, FakeMail>();
  labels = [
    { id: "INBOX", name: "INBOX", type: "system" },
    { id: "SENT", name: "SENT", type: "system" },
    { id: "TRASH", name: "TRASH", type: "system" },
    { id: "SPAM", name: "SPAM", type: "system" },
    { id: "Label_1", name: "Travel", type: "user" },
  ];
  changes: Change[] = [];
  expiredBefore = 0;
  pageSize = 100;
  watchStatus = 200;
  calls: string[] = [];
  intercept: ((path: string) => Promise<void> | void) | undefined;
  #next = 100;

  receive(mail: Partial<FakeMail> = {}): string {
    const id = mail.id ?? `m${String(this.mail.size + 1)}`;
    const added = {
      id,
      labels: ["INBOX", "UNREAD"],
      from: "Ada <ada@example.com>",
      to: ACCOUNT,
      cc: "",
      subject: "Hello",
      receivedAt: Date.now(),
      ...mail,
    };
    this.mail.set(id, added);
    this.#change({
      messagesAdded: [{ message: { id, labelIds: [...added.labels] } }],
    });
    return id;
  }

  archive(id: string): void {
    this.remove(id, "INBOX");
  }

  remove(id: string, label: string): void {
    const mail = this.mail.get(id);
    if (!mail) throw new Error("Missing mail");
    mail.labels = mail.labels.filter((item) => item !== label);
    this.#change({ labelsRemoved: [{ message: { id }, labelIds: [label] }] });
  }

  label(id: string, label: string): void {
    const mail = this.mail.get(id);
    if (mail === undefined) throw new Error(`No mail ${id}`);
    mail.labels.push(label);
    this.#change({
      labelsAdded: [
        { message: { id, labelIds: [...mail.labels] }, labelIds: [label] },
      ],
    });
  }

  moveOutOfSpam(id: string, destination: string, split: boolean): void {
    const mail = this.mail.get(id);
    if (!mail) throw new Error("Missing mail");
    mail.labels.push(destination);
    const labelsAdded = [
      { message: { id, labelIds: [...mail.labels] }, labelIds: [destination] },
    ];
    mail.labels = mail.labels.filter((label) => label !== "SPAM");
    const labelsRemoved = [{ message: { id }, labelIds: ["SPAM"] }];
    if (split) {
      this.#change({ labelsAdded });
      this.#change({ labelsRemoved });
    } else this.#change({ labelsAdded, labelsRemoved });
  }

  readonly handler = async ({ url, init }: RecordedOAuthRequest) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/revoke") return oauthJsonResponse({});
    const path = pathname.replace("/gmail/v1/users/me/", "");
    this.calls.push(`${init.method} ${path}`);
    await this.intercept?.(path);
    if (path === "profile")
      return oauthJsonResponse({ historyId: String(this.#next) });
    if (path === "labels") return oauthJsonResponse({ labels: this.labels });
    if (path === "watch")
      return oauthJsonResponse(
        { historyId: String(this.#next), expiration: "0" },
        this.watchStatus,
      );
    if (path === "stop") return oauthJsonResponse(null, 204);
    if (path === "history") {
      const start = Number(searchParams.get("startHistoryId"));
      if (start < this.expiredBefore) return oauthJsonResponse({}, 404);
      const types = searchParams.getAll("historyTypes");
      const all = this.changes.filter(
        (change) =>
          Number(change.id) > start &&
          (!change.labelsRemoved || types.includes("labelRemoved")),
      );
      const offset = Number(searchParams.get("pageToken") ?? 0);
      const end = offset + this.pageSize;
      return oauthJsonResponse({
        historyId: String(this.#next),
        history: all.slice(offset, end),
        ...(end < all.length ? { nextPageToken: String(end) } : {}),
      });
    }
    const mail = this.mail.get(path.replace("messages/", ""));
    if (mail === undefined) return oauthJsonResponse({}, 404);
    return oauthJsonResponse({
      id: mail.id,
      historyId: this.changes.findLast((change) =>
        [
          ...(change.messagesAdded ?? []),
          ...(change.labelsAdded ?? []),
          ...(change.labelsRemoved ?? []),
        ].some(({ message }) => message.id === mail.id),
      )?.id,
      internalDate: String(mail.receivedAt),
      snippet: `Preview of ${mail.id}`,
      labelIds: mail.labels,
      payload: {
        headers: [
          { name: "From", value: mail.from },
          { name: "To", value: mail.to },
          ...(mail.cc === "" ? [] : [{ name: "Cc", value: mail.cc }]),
          { name: "Subject", value: mail.subject },
        ],
      },
    });
  };

  #change(change: Omit<Change, "id">): void {
    this.changes.push({ id: String(++this.#next), ...change });
  }
}

export function seedGoogleConnection(
  cradle: Cradle,
  options: { id?: string; ref?: string; access?: ConnectionAccess } = {},
): string {
  const { id = "one", ref = "google/1", access = defaultAccess } = options;
  const row = seedOAuthIntegration(cradle, {
    id,
    key: `connection:${ref}`,
    configuration: googleConfiguration,
    clientSecret: randomUUID(),
    scopes: requestPermissions(access),
  });
  cradle.database
    .update(oauthIntegrationTable)
    .set({ connection: { provider: "google", access, requested: access } })
    .where(eq(oauthIntegrationTable.id, id))
    .run();
  seedOAuthAccount(cradle, row.id, {
    id: `account-${id}`,
    name: ACCOUNT,
    scopes: requestPermissions(access),
    expiresAt: null,
  });
  cradle.oauthRuntime.publish();
  return id;
}
