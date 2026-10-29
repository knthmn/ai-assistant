import * as z from "zod";

export const pushTransports = ["webpush", "fcm"] as const;
export type PushTransport = (typeof pushTransports)[number];

const PUSH_ENDPOINT_MAX_LENGTH = 2048;
export const PUSH_BODY_MAX_LENGTH = 500;

export const PUSH_CHANNELS = {
  attention: "attention",
  normal: "normal",
} as const;

const Base64Url = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+=*$/);

export const PushSubscribeInput = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(PUSH_ENDPOINT_MAX_LENGTH),
  keys: z.object({ p256dh: Base64Url, auth: Base64Url }),
  locale: z.string().min(1).max(35),
});
export type PushSubscribeInput = z.infer<typeof PushSubscribeInput>;

export const PushFcmSubscribeInput = z.object({
  token: z.string().min(1).max(4096),
  locale: z.string().min(1).max(35),
});
export type PushFcmSubscribeInput = z.infer<typeof PushFcmSubscribeInput>;

export const PushCapabilitiesDto = z.object({ fcm: z.boolean() });
export type PushCapabilitiesDto = z.infer<typeof PushCapabilitiesDto>;

export const PushDeviceDto = z.object({
  id: z.string(),
  browser: z.string().nullable(),
  system: z.string().nullable(),
  showContent: z.boolean(),
  createdAt: z.date(),
  lastSentAt: z.date().nullable(),
  current: z.boolean(),
});
export type PushDeviceDto = z.infer<typeof PushDeviceDto>;

export const PushDeviceListDto = z.array(PushDeviceDto);
export type PushDeviceListDto = z.infer<typeof PushDeviceListDto>;

export const PushDeviceUpdateInput = z.object({
  id: z.string().min(1),
  showContent: z.boolean(),
});
export type PushDeviceUpdateInput = z.infer<typeof PushDeviceUpdateInput>;

export const PushDeviceDeleteInput = z.object({ id: z.string().min(1) });
export type PushDeviceDeleteInput = z.infer<typeof PushDeviceDeleteInput>;

export type PushPayload = {
  title: string;
  body: string;
  tag: string;
  url: string;
  silent: boolean;
};
