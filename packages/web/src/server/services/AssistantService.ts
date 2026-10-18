import type { Extension } from "@earendil-works/pi-durable";

import type { MessageDto } from "@/definitions/message.defn";
import {
  createAssistantExtension,
  formatUserInput,
} from "@/server/agent/assistantExtension";
import type { Cradle } from "@/server/cradle";

export class AssistantService {
  readonly #extension: Extension;
  #started: Promise<void> | undefined;

  constructor(private deps: Cradle) {
    this.#extension = createAssistantExtension({
      sendMessage: (input) => {
        this.deps.message.append({ author: "assistant", ...input });
      },
      logger: this.deps.logger,
    });
  }

  public start(): Promise<void> {
    this.#started ??= this.deps.agent
      .start(this.#extension)
      .catch((error: unknown) => {
        this.#started = undefined;
        this.deps.logger.error({ err: error }, "Could not start the agent");
      });
    return this.#started;
  }

  public async replyTo(message: MessageDto): Promise<void> {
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
        this.deps.logger.warn(
          { messageId: message.id, reason: reply.reason, detail: reply.detail },
          "The agent did not answer the message",
        );
      }
    } catch (error) {
      this.deps.logger.error(
        { err: error, messageId: message.id },
        "Could not submit the message to the agent",
      );
    }
  }
}
