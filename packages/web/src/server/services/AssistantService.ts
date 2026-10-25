import type { Context } from "@earendil-works/chord";
import { defineExtension, type Extension } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import {
  createEditTool,
  createReadTool,
  createWriteTool,
} from "@earendil-works/pi-durable/tools";
import { err, ok, type Result } from "neverthrow";

import type { MessageDto } from "@/definitions/message.defn";
import { createActivityExtension } from "@/server/agent/activityExtension";
import {
  type AssistantReply,
  createAssistantExtension,
  formatUserInput,
} from "@/server/agent/assistantExtension";
import { createCoreExtension } from "@/server/agent/coreExtension";
import { createDocsExtension } from "@/server/agent/docsExtension";
import { type EnvFileError, stageEnvFiles } from "@/server/agent/envFiles";
import { createImageProcessor } from "@/server/agent/imageProcessor";
import { createInstructionsExtension } from "@/server/agent/instructionsExtension";
import { createKeepAwakeExtension } from "@/server/agent/keepAwakeExtension";
import { createMemoryExtension } from "@/server/agent/memoryExtension";
import { createOAuthExtension } from "@/server/agent/oauthExtension";
import { redactErrorForLog, redactExtension } from "@/server/agent/redaction";
import {
  createSecretBashTool,
  createSecretsExtension,
} from "@/server/agent/secretsExtension";
import { createSkillsExtension } from "@/server/agent/skillsExtension";
import { createSubagentExtension } from "@/server/agent/subagentExtension";
import { createTimersExtension } from "@/server/agent/timersExtension";
import { createWebExtension } from "@/server/agent/webExtension";
import { createWebhookExtension } from "@/server/agent/webhookExtension";
import type { Cradle } from "@/server/cradle";
import { docsIndex } from "@/server/docs/docsIndex";
import { userTimeZone } from "@/server/timers/schedule";

export class AssistantService {
  #started: Promise<void> | undefined;
  #isStarted = false;
  #inFlight = 0;
  constructor(private deps: Cradle) {}

  public start(): Promise<void> {
    this.#started ??= this.#extensions()
      .then((extensions) => this.deps.agent.start(extensions))
      .then(() => {
        this.deps.timerScheduler.start(this.deps.timer);
        this.deps.keepAwake.start({
          agent: this.deps.agent,
          activity: this.deps.activity,
        });
        this.#isStarted = true;
        this.deps.webhookDelivery.start();
      })
      .catch((error: unknown) => {
        this.#started = undefined;
        this.deps.logger.error({ err: error }, "Could not start the agent");
      });
    return this.#started;
  }

  public isStarted(): boolean {
    return this.#isStarted;
  }

  async #extensions(): Promise<Extension[]> {
    const images = await createImageProcessor().catch((error: unknown) => {
      this.deps.logger.warn(
        { err: error },
        "Could not load the image processor; large images are not resized",
      );
      return undefined;
    });
    const redactor = this.deps.redactor;
    const extensions = [
      createCoreExtension({
        idleStopSeconds: this.deps.config.sandbox.idleStopSeconds,
        browserIdleStopSeconds: this.deps.config.sandbox.browserIdleStopSeconds,
        timeZone: userTimeZone,
      }),
      createInstructionsExtension({ instructions: this.deps.instructions }),
      createDocsExtension({ pages: docsIndex() }),
      createAssistantExtension({
        needsReplyReminder: () => {
          const state = this.deps.agent.state();
          return state.awaitingReply && !state.replyReminded;
        },
        sendMessage: (reply, env, context) =>
          this.sendReply(reply, env, context),
      }),
      createActivityExtension({ activity: this.deps.activity }),
      createSubagentExtension({
        hold: () => this.deps.sandbox.hold(),
        redactor,
        logger: this.deps.logger,
      }),
      defineExtension({
        name: "coding-tools",
        tools: [
          createReadTool(images === undefined ? {} : { images }),
          createWriteTool(),
          createEditTool(),
          createSecretBashTool(this.deps.secretRuntime),
        ],
      }),
      createWebExtension({
        search: (input, signal) => this.deps.web.search(input, signal),
        fetch: (url, signal) => this.deps.web.fetch(url, signal),
      }),
      createSecretsExtension({
        secret: this.deps.secret,
        redactor,
      }),
      createOAuthExtension({ oauth: this.deps.oauth }),
      createMemoryExtension({
        memory: this.deps.memory,
        message: this.deps.message,
      }),
      createTimersExtension({ timer: this.deps.timer }),
      createWebhookExtension({ webhook: this.deps.webhook }),
      createSkillsExtension({ skill: this.deps.skill }),
      createKeepAwakeExtension({
        keepAwake: this.deps.keepAwake,
        idleStopSeconds: this.deps.config.sandbox.idleStopSeconds,
      }),
    ];
    return extensions.map((extension) => redactExtension(extension, redactor));
  }

  public async sendReply(
    reply: AssistantReply,
    env: ExecutionEnv | undefined,
    context: Context,
  ): Promise<Result<void, EnvFileError>> {
    const { message, upload } = this.deps;
    reply = { ...reply, text: this.deps.redactor.redact(reply.text) };
    if (reply.files.length === 0) {
      message.append({
        author: "assistant",
        level: reply.level,
        text: reply.text,
        sourceId: reply.sourceId,
      });
      return ok(undefined);
    }
    if (message.findBySourceId(reply.sourceId) !== undefined) {
      return ok(undefined);
    }
    if (env === undefined) {
      return err({
        type: "FILE_UNAVAILABLE",
        data: { message: "Files cannot be sent without a machine." },
      });
    }

    const staged = await stageEnvFiles(upload, env, reply.files, context);
    if (staged.isErr()) return err(staged.error);
    const files = staged.value;
    try {
      message.append({
        author: "assistant",
        level: reply.level,
        text: reply.text,
        sourceId: reply.sourceId,
        files,
      });
    } catch (error) {
      await upload.discard(files);
      throw error;
    }
    return ok(undefined);
  }

  public isWorking(): boolean {
    return this.#inFlight > 0;
  }

  public async replyTo(message: MessageDto): Promise<void> {
    this.#setInFlight(this.#inFlight + 1);
    const release = this.deps.sandbox.hold();
    try {
      await this.start();
      const reply = await this.deps.agent.submit({
        type: "input",
        content: formatUserInput(message),
        requestId: message.id,
        whenBusy: "steer",
        entry: { kind: "chat.user", data: { messageId: message.id } },
      });
      if (reply.status === "unanswered") {
        if (!this.#answered(message.id)) this.#publishReplyFailed(message.id);
        this.deps.logger.warn(
          {
            messageId: message.id,
            reason: reply.reason,
            detail:
              reply.detail === undefined
                ? undefined
                : this.deps.redactor.redact(reply.detail),
          },
          "The agent did not answer the message",
        );
      }
    } catch (error) {
      this.#publishReplyFailed(message.id);
      this.deps.logger.error(
        {
          err: redactErrorForLog(this.deps.redactor, error),
          messageId: message.id,
        },
        "Could not submit the message to the agent",
      );
    } finally {
      release();
      this.#setInFlight(this.#inFlight - 1);
    }
  }

  #setInFlight(count: number) {
    const wasWorking = this.isWorking();
    this.#inFlight = count;
    if (wasWorking !== this.isWorking()) {
      this.deps.chatEvents.publish("chat", {
        type: "status",
        working: this.isWorking(),
      });
    }
  }

  #answered(messageId: string): boolean {
    const state = this.deps.agent.state();
    return (
      state.lastPlacedChatMessageId !== undefined &&
      state.lastPlacedChatMessageId >= messageId &&
      !state.awaitingReply
    );
  }

  #publishReplyFailed(messageId: string) {
    this.deps.chatEvents.publish("chat", { type: "replyFailed", messageId });
  }
}
