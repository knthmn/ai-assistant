import type { Context } from "@earendil-works/chord";
import type { Extension } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { createCodingTools } from "@earendil-works/pi-durable/tools";
import { err, ok, type Result } from "neverthrow";

import type { MessageDto } from "@/definitions/message.defn";
import {
  type AssistantReply,
  createAssistantExtension,
  formatUserInput,
} from "@/server/agent/assistantExtension";
import { type EnvFileError, stageEnvFiles } from "@/server/agent/envFiles";
import { createImageProcessor } from "@/server/agent/imageProcessor";
import { createMachineExtension } from "@/server/agent/machineExtension";
import type { Cradle } from "@/server/cradle";

export class AssistantService {
  #started: Promise<void> | undefined;
  #inFlight = 0;

  constructor(private deps: Cradle) {}

  public start(): Promise<void> {
    this.#started ??= this.#extensions()
      .then((extensions) => this.deps.agent.start(extensions))
      .catch((error: unknown) => {
        this.#started = undefined;
        this.deps.logger.error({ err: error }, "Could not start the agent");
      });
    return this.#started;
  }

  async #extensions(): Promise<Extension[]> {
    const images = await createImageProcessor().catch((error: unknown) => {
      this.deps.logger.warn(
        { err: error },
        "Could not load the image processor; large images are not resized",
      );
      return undefined;
    });
    return [
      createAssistantExtension({
        sendMessage: (reply, env, context) =>
          this.sendReply(reply, env, context),
        logger: this.deps.logger,
      }),
      createCodingTools(images === undefined ? {} : { images }),
      createMachineExtension({
        idleStopSeconds: this.deps.config.sandbox.idleStopSeconds,
      }),
    ];
  }

  public async sendReply(
    reply: AssistantReply,
    env: ExecutionEnv | undefined,
    context: Context,
  ): Promise<Result<void, EnvFileError>> {
    const { message, upload } = this.deps;
    if (reply.files.length === 0) {
      message.append({
        author: "assistant",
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
        this.#publishReplyFailed(message.id);
        this.deps.logger.warn(
          { messageId: message.id, reason: reply.reason, detail: reply.detail },
          "The agent did not answer the message",
        );
      }
    } catch (error) {
      this.#publishReplyFailed(message.id);
      this.deps.logger.error(
        { err: error, messageId: message.id },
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

  #publishReplyFailed(messageId: string) {
    this.deps.chatEvents.publish("chat", { type: "replyFailed", messageId });
  }
}
