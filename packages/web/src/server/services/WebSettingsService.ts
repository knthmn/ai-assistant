import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import {
  type WebSearchProvider,
  type WebSettingsDto,
  type WebSettingsUpdateInput,
} from "@/definitions/webSettings.defn";
import type { Cradle } from "@/server/cradle";

const ApiKey = z.string().min(1);
const StoredWebSettingsSchema = z.strictObject({
  provider: z.enum(["exa", "brave"]),
  apiKeys: z.strictObject({
    exa: ApiKey.optional(),
    brave: ApiKey.optional(),
  }),
});
type StoredWebSettings = z.infer<typeof StoredWebSettingsSchema>;

export type WebSearchCredentials = {
  provider: WebSearchProvider;
  apiKey?: string;
};

export type WebSettingsError = { type: "WEB_SETTINGS_UNAVAILABLE" };

const defaults: StoredWebSettings = {
  provider: "exa",
  apiKeys: {},
};

export class WebSettingsService {
  constructor(private deps: Cradle) {}

  public get(): Result<WebSettingsDto, WebSettingsError> {
    return this.#read().map(toDto);
  }

  public getCredentials(): Result<WebSearchCredentials, WebSettingsError> {
    return this.#read().map(({ provider, apiKeys }) => ({
      provider,
      ...(apiKeys[provider] === undefined ? {} : { apiKey: apiKeys[provider] }),
    }));
  }

  public update(
    input: WebSettingsUpdateInput,
  ): Result<WebSettingsDto, WebSettingsError> {
    const current = this.#read();
    if (current.isErr()) return err(current.error);

    const apiKey = input.apiKey?.trim();
    const apiKeys = { ...current.value.apiKeys };
    if (input.removeKey === true) {
      if (input.provider === "exa") {
        delete apiKeys.exa;
      } else {
        delete apiKeys.brave;
      }
    } else if (apiKey !== undefined && apiKey.length > 0) {
      apiKeys[input.provider] = apiKey;
    }

    const settings = { provider: input.provider, apiKeys };
    const written = this.#write(settings);
    return written.map(() => toDto(settings));
  }

  #read(): Result<StoredWebSettings, WebSettingsError> {
    try {
      const contents = readFileSync(this.deps.paths.webSettingsFile, "utf8");
      const parsed = StoredWebSettingsSchema.safeParse(JSON.parse(contents));
      return parsed.success
        ? ok(parsed.data)
        : err({ type: "WEB_SETTINGS_UNAVAILABLE" });
    } catch (error) {
      if (isMissingFile(error)) return ok(defaults);
      return err({ type: "WEB_SETTINGS_UNAVAILABLE" });
    }
  }

  #write(settings: StoredWebSettings): Result<void, WebSettingsError> {
    const destination = this.deps.paths.webSettingsFile;
    const temporary = join(
      dirname(destination),
      `.${basename(destination)}.${process.pid}.${randomUUID()}.tmp`,
    );

    try {
      writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      });
      renameSync(temporary, destination);
      return ok(undefined);
    } catch {
      try {
        unlinkSync(temporary);
      } catch (error) {
        if (!isMissingFile(error)) {
          return err({ type: "WEB_SETTINGS_UNAVAILABLE" });
        }
      }
      return err({ type: "WEB_SETTINGS_UNAVAILABLE" });
    }
  }
}

function toDto(settings: StoredWebSettings): WebSettingsDto {
  return {
    provider: settings.provider,
    configured: {
      exa: settings.apiKeys.exa !== undefined,
      brave: settings.apiKeys.brave !== undefined,
    },
  };
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
