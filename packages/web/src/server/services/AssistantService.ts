import { isDeepStrictEqual } from "node:util";

import type { Context } from "@earendil-works/chord/context";
import { defineExtension, type Extension } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import {
  createEditTool,
  createReadTool,
  createWriteTool,
} from "@earendil-works/pi-durable/tools";
import { err, ok, type Result } from "neverthrow";

import { type AgentStatus, type MessageDto } from "@/definitions/message.defn";
import { MAIN_THREAD, type ThreadRef } from "@/definitions/thread.defn";
import { createActivityExtension } from "@/server/agent/activityExtension";
import {
  createAgentsExtension,
  createInterruptExtension,
  createSubagentRunExtension,
  SUBAGENT_RUN_EXTENSION_NAME,
} from "@/server/agent/agentsExtension";
import type { AgentState } from "@/server/agent/agentState";
import {
  type AssistantReply,
  type MessageEdit,
  createAssistantExtension,
  formatUserInput,
  REPLY_TO_NOT_FOUND_TEXT,
  type ReplyError,
} from "@/server/agent/assistantExtension";
import {
  CHAT_USER_ENTRY_KIND,
  type ChatWork,
  chatsOf,
  openChatWork,
  type ReplyStatus,
} from "@/server/agent/chatWork";
import { createCompactionLogExtension } from "@/server/agent/compactionLogExtension";
import { createConnectionExtension } from "@/server/agent/connectionExtension";
import { createCoreExtension } from "@/server/agent/coreExtension";
import { createDocsExtension } from "@/server/agent/docsExtension";
import { stageEnvFiles } from "@/server/agent/envFiles";
import {
  createHostReadTool,
  isMainAgentCall,
} from "@/server/agent/hostReadTool";
import { createImageProcessor } from "@/server/agent/imageProcessor";
import { USER_INPUT_WHEN_BUSY } from "@/server/agent/inputOrder";
import { createInstructionsExtension } from "@/server/agent/instructionsExtension";
import { createKeepAwakeExtension } from "@/server/agent/keepAwakeExtension";
import {
  createLiveStatusExtension,
  LIVE_STATUS_EXTENSION_NAME,
} from "@/server/agent/liveStatusExtension";
import { createMemoryExtension } from "@/server/agent/memoryExtension";
import { createOAuthExtension } from "@/server/agent/oauthExtension";
import { redactErrorForLog, redactExtension } from "@/server/agent/redaction";
import {
  createSecretBashTool,
  createSecretsExtension,
} from "@/server/agent/secretsExtension";
import { createSkillsExtension } from "@/server/agent/skillsExtension";
import { THREAD_NOT_FOUND_TEXT, threadLabel } from "@/server/agent/threadLabel";
import { createThreadsExtension } from "@/server/agent/threadsExtension";
import { createTimersExtension } from "@/server/agent/timersExtension";
import { createWatchExtension } from "@/server/agent/watchExtension";
import { createWebExtension } from "@/server/agent/webExtension";
import { createWebhookExtension } from "@/server/agent/webhookExtension";
import type { Cradle } from "@/server/cradle";
import { docsIndex } from "@/server/docs/docsIndex";
import { AGENT_SKILLS_VM_DIR, DOCS_VM_DIR } from "@/server/sandbox/vmPaths";
import type { MessageEditError } from "@/server/services/MessageService";
import { userTimeZone } from "@/server/timers/schedule";
import { checkImageReferences } from "@/server/uploads/imageReferences";

export const SANDBOX_RECOVERED_TEXT =
  "The machine stopped answering and was restarted. Work since the last save may be incomplete.";

export class AssistantService {
  #started: Promise<void> | undefined;
  #isStarted = false;
  #working = false;
  #chatWork: readonly ChatWork[] = [];
  #submitting = new Set<string>();
  #workingReplies = new Set<string>();
  #watchingAgents = false;
  #lastPlaced: string | undefined;
  #watchingSandbox = false;
  constructor(private deps: Cradle) {}

  public start(): Promise<void> {
    this.#watchSandbox();
    void this.deps.link.backfill();
    this.deps.linkPreview.start();
    this.#started ??= this.#extensions()
      .then((extensions) =>
        this.deps.agent.start(extensions, {
          assistantExcluded: [
            SUBAGENT_RUN_EXTENSION_NAME,
            LIVE_STATUS_EXTENSION_NAME,
          ],
        }),
      )
      .then(() => {
        this.deps.agent.watch((state) => {
          this.#onAgentState(state);
        });
        this.#onAgentState(this.deps.agent.state(), true);
        if (!this.#watchingAgents) {
          this.#watchingAgents = true;
          this.deps.agentLiveStatus.watch(() => {
            this.#publishStatus();
          });
        }
        void this.deps.agentLiveStatus.start();
        this.deps.timerScheduler.start(this.deps.timer);
        this.#isStarted = true;
        this.deps.webhookDelivery.start();
        this.deps.watchDelivery.notify();
        this.deps.watchCheck.start();
        this.deps.browserReminder.start();
      })
      .catch((error: unknown) => {
        this.#started = undefined;
        this.#publishStatus();
        this.deps.logger.error({ err: error }, "Could not start the agent");
      });
    return this.#started;
  }

  public isStarted(): boolean {
    return this.#isStarted;
  }

  #watchSandbox() {
    if (this.#watchingSandbox) return;
    this.#watchingSandbox = true;
    this.deps.sandbox.onRecovered((reason) => {
      try {
        this.deps.activity.append({
          threadId: null,
          level: "warning",
          text: `${SANDBOX_RECOVERED_TEXT} Reason: ${reason}.`,
        });
      } catch (error) {
        this.deps.logger.error(
          { err: error },
          "Could not log the sandbox recovery to Activity",
        );
      }
    });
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
        timeZone: userTimeZone,
      }),
      createCompactionLogExtension({ logger: this.deps.logger }),
      createInstructionsExtension({ instructions: this.deps.instructions }),
      createDocsExtension({ pages: docsIndex() }),
      createAssistantExtension({
        needsReplyReminder: () => {
          const state = this.deps.agent.state();
          return state.awaitingReply && !state.replyReminded;
        },
        sendMessage: async (reply, env, context) =>
          (await this.sendReply(reply, env, context)).map(({ id }) => ({
            id,
            closes: this.#closedBy(id, reply.status),
          })),
        editMessage: (edit) => this.editReply(edit),
      }),
      createThreadsExtension({
        thread: this.deps.thread,
        activity: this.deps.activity,
        redactor: this.deps.redactor,
        logger: this.deps.logger,
      }),
      createActivityExtension({
        activity: this.deps.activity,
        thread: this.deps.thread,
      }),
      createAgentsExtension({
        hold: () => this.deps.sandbox.hold(),
        abortTask: (id) => this.deps.agent.abortTask(id),
        threads: {
          exists: (id) => this.deps.thread.exists(id),
          label: (id) => {
            const thread = this.deps.thread.get(id);
            return thread === undefined ? id : threadLabel(thread);
          },
        },
        onChange: () => {
          this.deps.agentLiveStatus.refresh();
        },
        redactor,
        logger: this.deps.logger,
      }),
      createSubagentRunExtension({
        hold: () => this.deps.sandbox.hold(),
        abortConversation: (id) => this.deps.agent.abortConversation(id),
        redactor,
        logger: this.deps.logger,
      }),
      createInterruptExtension(),
      defineExtension({
        name: "coding-tools",
        tools: [
          createHostReadTool(
            createReadTool(images === undefined ? {} : { images }),
            {
              folders: [
                { vmDir: AGENT_SKILLS_VM_DIR, hostDir: this.deps.paths.skills },
                { vmDir: DOCS_VM_DIR, hostDir: this.deps.paths.docs },
              ],
              useHost: isMainAgentCall,
            },
          ),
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
      createConnectionExtension(this.deps),
      createMemoryExtension({
        memory: this.deps.memory,
        message: this.deps.message,
      }),
      createTimersExtension({ timer: this.deps.timer }),
      createWatchExtension({ watch: this.deps.watch }),
      createWebhookExtension({ webhook: this.deps.webhook }),
      createSkillsExtension({ skill: this.deps.skill }),
      createKeepAwakeExtension({
        sandbox: this.deps.sandbox,
        activity: this.deps.activity,
        logger: this.deps.logger,
        idleStopSeconds: this.deps.config.sandbox.idleStopSeconds,
        maxMinutes: this.deps.config.sandbox.maxKeepAwakeMinutes,
      }),
    ];
    const redacted = extensions.map((extension) =>
      redactExtension(extension, redactor),
    );
    return [
      ...redacted,
      createLiveStatusExtension({
        toolNames: redacted.flatMap((extension) =>
          (extension.tools ?? []).map((tool) => tool.name),
        ),
        redactor,
        onChange: () => {
          this.deps.agentLiveStatus.refresh();
        },
      }),
    ];
  }

  public async sendReply(
    reply: Omit<AssistantReply, "status">,
    env: ExecutionEnv | undefined,
    context: Context,
  ): Promise<Result<{ id: string }, ReplyError>> {
    const { message, upload } = this.deps;
    reply = { ...reply, text: this.deps.redactor.redact(reply.text) };
    const existing = message.findBySourceId(reply.sourceId);
    if (existing !== undefined) return ok({ id: existing.id });
    if (
      reply.thread !== MAIN_THREAD &&
      !this.deps.thread.exists(reply.thread)
    ) {
      return err({
        type: "THREAD_NOT_FOUND",
        data: {
          message: THREAD_NOT_FOUND_TEXT,
        },
      });
    }
    if (reply.replyTo !== undefined && !message.exists(reply.replyTo)) {
      return err({
        type: "MESSAGE_NOT_FOUND",
        data: { message: REPLY_TO_NOT_FOUND_TEXT },
      });
    }
    if (reply.files.length === 0) {
      const invalid = checkImageReferences(reply.text, []);
      if (invalid !== undefined) return err(invalid);
      const sent = message.append({
        author: "assistant",
        level: reply.level,
        thread: reply.thread,
        text: reply.text,
        sourceId: reply.sourceId,
        replyToId: reply.replyTo,
      });
      return ok({ id: sent.id });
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
    const invalid = checkImageReferences(reply.text, files);
    if (invalid !== undefined) {
      await upload.discard(files);
      return err(invalid);
    }
    try {
      const sent = message.append({
        author: "assistant",
        level: reply.level,
        thread: reply.thread,
        text: reply.text,
        sourceId: reply.sourceId,
        replyToId: reply.replyTo,
        files,
      });
      return ok({ id: sent.id });
    } catch (error) {
      await upload.discard(files);
      throw error;
    }
  }

  public editReply(
    edit: MessageEdit,
  ): Result<{ changed: boolean }, MessageEditError> {
    return this.deps.message.editAssistantText({
      id: edit.messageId,
      text: this.deps.redactor.redact(edit.text),
    });
  }

  public status(): AgentStatus {
    return {
      working: this.#working,
      assistantChats: this.#assistantChats(),
      agents:
        this.deps.agentLiveStatus.list() ??
        (this.#started === undefined ? [] : null),
    };
  }

  #closedBy(replyId: string, status: ReplyStatus): string[] {
    if (status === "working") {
      this.#workingReplies.add(replyId);
      return [];
    }
    const placed = new Set(this.deps.agent.placedChatMessageIds());
    const read = this.deps.agent
      .state()
      .chatWork.filter(
        (item) => item.type === "reply" || placed.has(item.messageId),
      );
    const open = [...new Set([...openChatWork(read), ...this.#workingReplies])];
    const threadIds = this.deps.thread.threadIdsOf([replyId, ...open]);
    return open.filter((id) => threadIds.get(id) === threadIds.get(replyId));
  }

  #assistantChats(): ThreadRef[] {
    const placed = new Set(
      this.#submitting.size === 0 ? [] : this.deps.agent.placedChatMessageIds(),
    );
    const open = [
      ...openChatWork(this.#chatWork),
      ...[...this.#submitting].filter((messageId) => !placed.has(messageId)),
    ];
    return chatsOf(open, this.deps.thread.threadIdsOf(open));
  }

  #onAgentState(state: AgentState, initial = false) {
    if (initial || state.lastPlacedChatMessageId !== this.#lastPlaced) {
      this.#lastPlaced = state.lastPlacedChatMessageId;
      try {
        this.deps.message.markRead(this.deps.agent.placedChatMessageIds());
      } catch (error) {
        this.deps.logger.error(
          { err: error },
          "Could not mark the placed chat messages as read",
        );
      }
    }
    if (
      state.working === this.#working &&
      isDeepStrictEqual(state.chatWork, this.#chatWork)
    ) {
      return;
    }
    if (this.#working && !state.working) this.deps.watchDelivery.notify();
    this.#working = state.working;
    if (!state.working) this.#workingReplies.clear();
    this.#chatWork = state.chatWork;
    this.#publishStatus();
  }

  #publishStatus() {
    this.deps.chatEvents.publish("chat", { type: "status" });
  }

  public async replyTo(message: MessageDto): Promise<void> {
    const release = this.deps.sandbox.hold();
    this.#submitting.add(message.id);
    this.#publishStatus();
    try {
      await this.start();
      const reply = await this.deps.agent.submit({
        type: "input",
        content: formatUserInput(
          message,
          message.threadId === null
            ? null
            : (this.deps.thread.get(message.threadId) ?? null),
        ),
        requestId: message.id,
        whenBusy: USER_INPUT_WHEN_BUSY,
        entry: { kind: CHAT_USER_ENTRY_KIND, data: { messageId: message.id } },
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
      this.#submitting.delete(message.id);
      this.#publishStatus();
      release();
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
