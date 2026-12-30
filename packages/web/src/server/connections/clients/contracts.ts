import type { OutlookEventData } from "./outlookCalendar";

export type ProviderRequest = (request: {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  binary?: boolean;
  binaryLimit?: number;
  upload?: boolean;
  signal?: AbortSignal;
}) => Promise<Response>;
export type CreateClient<Client> = (
  request: ProviderRequest,
  account: { name: string; personal: boolean },
) => Client;
export class ClientError extends Error {
  constructor(
    message: string,
    readonly untrusted?: string,
    readonly status?: number,
    readonly providerCode?: string,
  ) {
    super(message);
  }
}
export const maxAttachmentCount = 20;
export const maxAttachmentBytes = 24 * 1024 * 1024;
export type FileData = { name: string; data: Uint8Array };
export type Attachment = {
  id: string;
  name: string;
  size: number;
  link?: string;
};
export type Message = {
  id: string;
  idMayChangeOnMove?: boolean;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  labels: string[];
  text?: string;
  attachments?: Attachment[];
};
export type Page = { pageToken?: string; limit?: number };
export type MailInput = {
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  body: string;
  replyTo?: string;
  files?: FileData[];
};
export interface MailClient {
  search(input: Page & { query?: string; labels?: boolean }): Promise<{
    messages?: Message[];
    note?: string;
    labels?: { name: string; id: string }[];
    next?: string;
  }>;
  read(input: { messageId: string; thread?: boolean }): Promise<Message[]>;
  download(input: {
    messageId: string;
    attachmentId: string;
  }): Promise<FileData>;
  draft(input: {
    draftId?: string;
    message?: MailInput;
  }): Promise<{ id: string }>;
  organize(input: {
    messageId: string;
    add?: string[];
    remove?: string[];
  }): Promise<{ id: string }>;
  send(
    input: MailInput | { draftId: string },
  ): Promise<{ id?: string; accepted?: boolean }>;
}
export type CalendarTarget = {
  calendar: string;
  eventId: string;
  series?: boolean;
};
export type CalendarEvent = {
  id: string;
  title?: string;
  description?: string;
  location?: string;
  start?: string;
  end?: string;
  attendees?: string[];
  rooms?: string[];
  organizer?: string;
  recurring?: boolean;
  cancelled?: boolean;
  seriesId?: string;
  link?: string;
};
export type Changes = {
  title?: string;
  description?: string;
  location?: string;
  start?: string;
  end?: string;
  guests?: string[];
};
export type CheckedEvent = {
  outlook?: OutlookEventData;
  id: string;
  etag: string;
  guests: string[];
  self?: string;
  organizer?: string;
  attendees?: {
    email: string;
    resource?: boolean | undefined;
    optional?: boolean | undefined;
    responseStatus?: string | undefined;
  }[];
};
export type EventResult = { id: string } & (
  | { notified: string[]; mayNotify?: never }
  | { mayNotify: string[]; notified?: never }
);
export interface CalendarClient {
  list(
    input: Page & {
      calendar?: string;
      eventId?: string;
      start?: string;
      end?: string;
      query?: string;
    },
  ): Promise<{
    calendars?: { id: string; name: string }[];
    events?: CalendarEvent[];
    range?: { start: string; end: string };
    next?: string;
  }>;
  availability(input: {
    calendars: string[];
    start: string;
    end: string;
  }): Promise<
    Record<
      string,
      { busy: { start: string; end: string }[]; unavailable: boolean }
    >
  >;
  check(
    target: CalendarTarget,
    account: string,
    action: "respond" | "change",
  ): Promise<CheckedEvent>;
  save(
    calendar: string,
    changes: Changes,
    previous?: CheckedEvent,
  ): Promise<EventResult>;
  delete(calendar: string, previous: CheckedEvent): Promise<EventResult>;
  respond(
    calendar: string,
    previous: CheckedEvent,
    response: "accepted" | "declined" | "tentative",
  ): Promise<EventResult>;
}
export type NotionResult = Record<string, unknown>;
export interface NotionClient {
  search(input: {
    query?: string;
    type?: "page" | "database";
    pageToken?: string;
    limit?: number;
  }): Promise<NotionResult>;
  read(input: {
    target: string;
    comments?: boolean;
    pageToken?: string;
  }): Promise<NotionResult>;
  query(input: {
    database: string;
    filter?: Record<string, unknown>;
    sorts?: Record<string, unknown>[];
    columns?: string[];
    pageToken?: string;
    limit?: number;
  }): Promise<NotionResult>;
  create(input: {
    page?: string;
    database?: string;
    title?: string;
    properties?: Record<string, unknown>;
    content?: string;
  }): Promise<NotionResult>;
  edit(input: NotionEdit & { page: string }): Promise<NotionResult>;
  comment(input: {
    page?: string;
    block?: string;
    discussion?: string;
    text: string;
  }): Promise<NotionResult>;
}
export type NotionEdit = {
  title?: string;
  properties?: Record<string, unknown>;
  replace?: { old: string; new: string; all?: boolean }[];
  insert?: { content: string; position: "start" | "end" };
  content?: string;
};
