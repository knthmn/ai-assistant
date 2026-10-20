import type { Extension } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";

import type { MessageDto } from "@/definitions/message.defn";
import {
  createAssistantExtension,
  formatUserInput,
} from "@/server/agent/assistantExtension";
import { createMachineExtension } from "@/server/agent/machineExtension";
import type { Cradle } from "@/server/cradle";

export class AssistantService {
  readonly #extensions: readonly Extension[];
  #started: Promise<void> | undefined;
  #inFlight = 0;

  constructor(private deps: Cradle) {
    this.#extensions = [
      createAssistantExtension({
        sendMessage: (input) => {
          this.deps.message.append({ author: "assistant", ...input });
        },
        logger: this.deps.logger,
      }),
      CodingTools,
      createMachineExtension({
        idleStopSeconds: this.deps.config.sandbox.idleStopSeconds,
      }),
    ];
  }

  public start(): Promise<void> {
    this.#started ??= this.deps.agent
      .start(this.#extensions)
      .catch((error: unknown) => {
        this.#started = undefined;
        this.deps.logger.error({ err: error }, "Could not start the agent");
      });
    return this.#started;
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
