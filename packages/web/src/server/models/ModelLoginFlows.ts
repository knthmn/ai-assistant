import { randomUUID } from "node:crypto";

import type {
  AuthEvent,
  AuthInteraction,
  AuthPrompt,
  Models,
} from "@earendil-works/pi-ai";

import type {
  LoginMethod,
  LoginProviderId,
  ModelLoginEvent,
} from "@/definitions/models.defn";
import type { ModelSettingsStore } from "@/server/models/ModelSettingsStore";

export const LOGIN_TIMEOUT_MS = 15 * 60 * 1000;
const AGENT_NAME = "AI Assistant";
const METHOD_IDS: Record<LoginMethod, string> = {
  browser: "browser",
  deviceCode: "device_code",
  copyCode: "copy_code",
};
const FAILURE_MAX_LENGTH = 500;

type Flow = {
  id: string;
  controller: AbortController;
  answer: ((value: string) => void) | undefined;
};

export class ModelLoginFlows {
  #current: Flow | undefined;

  constructor(
    private deps: {
      models: Pick<Models, "login">;
      settings: Pick<ModelSettingsStore, "hostId" | "update">;
    },
  ) {}

  answer(flowId: string, value: string): boolean {
    const flow = this.#current;
    if (flow?.id !== flowId || flow.answer === undefined) return false;
    flow.answer(value);
    flow.answer = undefined;
    return true;
  }

  async *run(
    provider: LoginProviderId,
    method: LoginMethod,
    signal: AbortSignal | undefined,
  ): AsyncGenerator<ModelLoginEvent> {
    this.#current?.controller.abort();
    const flow: Flow = {
      id: randomUUID(),
      controller: new AbortController(),
      answer: undefined,
    };
    this.#current = flow;
    const abort = AbortSignal.any([
      flow.controller.signal,
      AbortSignal.timeout(LOGIN_TIMEOUT_MS),
      ...(signal === undefined ? [] : [signal]),
    ]);

    const queue: ModelLoginEvent[] = [];
    let wake: (() => void) | undefined;
    const push = (event: ModelLoginEvent) => {
      queue.push(event);
      wake?.();
    };

    const interaction: AuthInteraction = {
      signal: abort,
      notify: (event) => {
        const mapped = toLoginEvent(event);
        if (mapped !== undefined) push(mapped);
      },
      prompt: (prompt) => this.#prompt(flow, method, prompt, abort, push),
    };

    let finished = false;
    void this.deps.models
      .login(provider, "oauth", interaction, {
        getDeviceId: () => this.deps.settings.hostId(),
        agentName: AGENT_NAME,
      })
      .then(
        () => {
          if (provider === "openai") {
            this.deps.settings.update((settings) => ({
              ...settings,
              providers: {
                ...settings.providers,
                openai: { region: "global" },
              },
            }));
          }
          push({ type: "done" });
        },
        (error: unknown) => {
          push({ type: "failed", message: failureMessage(error, abort) });
        },
      )
      .finally(() => {
        finished = true;
        wake?.();
      });

    try {
      yield { type: "started", flowId: flow.id };
      for (;;) {
        const event = queue.shift();
        if (event !== undefined) {
          yield event;
          if (event.type === "done" || event.type === "failed") return;
          continue;
        }
        if (finished) return;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
      }
    } finally {
      flow.controller.abort();
      if (this.#current === flow) this.#current = undefined;
    }
  }

  #prompt(
    flow: Flow,
    method: LoginMethod,
    prompt: AuthPrompt,
    abort: AbortSignal,
    push: (event: ModelLoginEvent) => void,
  ): Promise<string> {
    if (prompt.type === "select") {
      const choice = prompt.options.find(
        (option) => option.id === METHOD_IDS[method],
      );
      return choice === undefined
        ? Promise.reject(new Error("This sign-in method is not supported"))
        : Promise.resolve(choice.id);
    }
    if (prompt.type !== "manual_code") {
      return Promise.reject(new Error("This sign-in method is not supported"));
    }

    const signals = AbortSignal.any(
      prompt.signal === undefined ? [abort] : [abort, prompt.signal],
    );
    return new Promise<string>((resolve, reject) => {
      const answer = (value: string) => {
        signals.removeEventListener("abort", cancel);
        resolve(value);
      };
      function cancel() {
        if (flow.answer === answer) flow.answer = undefined;
        reject(new Error("The sign-in was cancelled"));
      }
      if (signals.aborted) {
        cancel();
        return;
      }
      signals.addEventListener("abort", cancel, { once: true });
      flow.answer = answer;
      push({ type: "codeRequested" });
    });
  }
}

function toLoginEvent(event: AuthEvent): ModelLoginEvent | undefined {
  switch (event.type) {
    case "auth_url":
      return { type: "authUrl", url: event.url };
    case "device_code":
      return {
        type: "deviceCode",
        userCode: event.userCode,
        verificationUri: event.verificationUri,
      };
    case "progress":
      return { type: "progress" };
    case "info":
      return undefined;
  }
}

function failureMessage(error: unknown, abort: AbortSignal): string {
  if (abort.aborted) return "The sign-in was cancelled or timed out.";
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, FAILURE_MAX_LENGTH);
}
