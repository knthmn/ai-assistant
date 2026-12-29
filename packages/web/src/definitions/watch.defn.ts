import * as z from "zod";

import {
  connectionProviders,
  type ConnectionProvider,
} from "./connection.defn.ts";

export const watchableProviders: readonly ConnectionProvider[] = [
  "google",
  "outlook",
  "notion",
];
export const WATCH_CHECK_MINUTES = 5;
export const WATCH_CHECK_INTERVAL_MS = WATCH_CHECK_MINUTES * 60 * 1000;
export const WATCHES_MAX = 100;
export const WATCH_NAME_MAX_LENGTH = 80;
export const WATCH_INSTRUCTION_MAX_LENGTH = 4000;
export const WATCH_FOLDERS_MAX = 10;
export const WATCH_FILTER_VALUES_MAX = 50;
export const WATCH_FILTER_VALUE_MAX_LENGTH = 254;

export const NOTION_SETUP_MS = 15 * 60 * 1000;
export const NOTION_RETRY_MS = 24 * 60 * 60 * 1000;
export const notionWatchEvents = ["notion.comment", "notion.edit"] as const;
export type NotionWatchEvent = (typeof notionWatchEvents)[number];
export const watchEvents = ["mail.new", ...notionWatchEvents] as const;
export const notionProblems = ["page", "comments", "missed"] as const;
export const watchProblems = [
  "signin",
  "client",
  "read",
  "folder",
  "expired",
  "approval",
  "check",
  "setup",
  ...notionProblems,
] as const;
export const pushProblems = ["topic", "account"] as const;

const filterValues = z
  .array(z.string().max(WATCH_FILTER_VALUE_MAX_LENGTH))
  .max(WATCH_FILTER_VALUES_MAX);
const WatchFolder = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["spam", "trash"]).optional(),
  missing: z.boolean().optional(),
});
export type WatchFolder = z.infer<typeof WatchFolder>;
export const MailFilters = z.object({
  folders: z.array(WatchFolder).min(1).max(WATCH_FOLDERS_MAX),
  from: filterValues,
  to: filterValues,
  subject: filterValues,
});
export type MailFilters = z.infer<typeof MailFilters>;

export const NotionFilters = z.object({
  page: z.object({ id: z.string(), name: z.string() }),
});
export type NotionFilters = z.infer<typeof NotionFilters>;
export const WatchDto = z.object({
  id: z.string(),
  name: z.string(),
  event: z.enum(watchEvents),
  connection: z.object({
    id: z.string(),
    ref: z.string(),
    provider: z.enum(connectionProviders),
    account: z.string(),
    name: z.string().optional(),
  }),
  filters: z.union([
    MailFilters.extend({
      folders: z
        .array(WatchFolder.omit({ id: true }))
        .min(1)
        .max(WATCH_FOLDERS_MAX),
    }),
    NotionFilters,
  ]),
  instruction: z.string(),
  problem: z.enum(watchProblems).nullable(),
  lastMatchAt: z.date().nullable(),
  createdAt: z.date(),
});
export type WatchDto = z.infer<typeof WatchDto>;

export const PushSetup = z.object({
  topic: z
    .string()
    .trim()
    .max(512)
    .regex(/^projects\/[a-z][a-z\d.:-]+\/topics\/[A-Za-z][\w.~+%-]{2,254}$/u),
  serviceAccount: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});
export type PushSetup = z.infer<typeof PushSetup>;

export const WatchSourceDto = z.object({
  connectionId: z.string(),
  endpoint: z.string(),
  push: z
    .object({
      topic: z.string(),
      serviceAccount: z.string(),
      problem: z.enum(pushProblems).nullable(),
    })
    .nullable(),
});
export type WatchSourceDto = z.infer<typeof WatchSourceDto>;

export const WatchListDto = z.object({
  watches: z.array(WatchDto),
  sources: z.array(WatchSourceDto),
  delayedOutlook: z.array(z.string()).optional(),
});
export type WatchListDto = z.infer<typeof WatchListDto>;

export const WatchIdInput = z.object({ id: z.string().min(1) });
export const ConnectionIdInput = z.object({ connectionId: z.string().min(1) });
export const PushSetupInput = PushSetup.extend(ConnectionIdInput.shape);
export type PushSetupInput = z.infer<typeof PushSetupInput>;

export const NotionSetupDto = z.object({
  state: z.enum(["none", "waiting", "received", "expired", "enabled"]),
  revision: z.string(),
  endpoint: z.string().nullable(),
  expiresAt: z.date().nullable(),
  lastNotificationAt: z.date().nullable(),
});
export type NotionSetupDto = z.infer<typeof NotionSetupDto>;
export const NotionTokenCopyInput = ConnectionIdInput.extend({
  revision: z.string(),
});
export type NotionTokenCopyInput = z.infer<typeof NotionTokenCopyInput>;
export const NotionSetupChangeInput = NotionTokenCopyInput.extend({
  action: z.enum(["start", "enable", "reset"]),
  watchCount: z.number().int().nonnegative(),
});
export type NotionSetupChangeInput = z.infer<typeof NotionSetupChangeInput>;
