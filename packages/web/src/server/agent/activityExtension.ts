import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  section,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";

import {
  ACTIVITY_SEARCH_MAX_LENGTH,
  ACTIVITY_TEXT_MAX_LENGTH,
  type ActivityDto,
  type ActivityLevel,
  activityLevels,
} from "@/definitions/activity.defn";
import { formatLocalTime } from "@/server/agent/formatLocalTime";
import { toolSourceId } from "@/server/agent/toolSourceId";
import type { ActivityService } from "@/server/services/ActivityService";

export const ACTIVITY_EXTENSION_NAME = "activity";

const SEARCH_LIMIT_DEFAULT = 10;
const SEARCH_LIMIT_MAX = 20;
const SEARCH_TEXT_MAX_LENGTH = 1000;

const LEVEL_DESCRIPTIONS: Record<ActivityLevel, string> = {
  verbose:
    "routine detail, mainly why a background input caused no action. Hidden by default.",
  info: "completed work or meaningful background work.",
  warning: "partial success, or something the user may want to look at.",
  failure: "the intended workflow did not complete.",
};

const LEVEL_GUIDE = activityLevels
  .map((level) => `${level}: ${LEVEL_DESCRIPTIONS[level]}`)
  .join(" ");

function activityLevelParameter(description: string) {
  return Type.Union(
    activityLevels.map((level) => Type.Literal(level)),
    { description },
  );
}

const PROMPT = [
  "Chat is for communication with the user. Activity is a separate history of meaningful work that you performed.",
  "After material external side effects or meaningful background work, use log_activity once for the whole task or workflow. Write one concise Markdown summary of the result, not a sequence of steps.",
  `Give each entry a level. Levels, from low to high: ${LEVEL_GUIDE}`,
  "If a background input was intentionally ignored and you send no Chat message, log a verbose entry that names the input and explains why no action was needed.",
  "If a warning or failure needs the user to decide or act now, also send an attention Chat message. Activity itself never interrupts the user.",
  "add_message ends your run. When you need both, call log_activity first, then add_message.",
  "Do not log routine reads, internal reasoning, raw tool calls, or ordinary discussion that belongs only in Chat.",
  "Activity is explanatory history, not a deduplication or workflow state store.",
  "For a background input, such as a timer wake, a webhook request or a subagent report, you may finish without add_message or log_activity when neither is useful. Always answer a user message with add_message.",
].join("\n");

type ActivityTools = {
  activity: Pick<ActivityService, "append" | "search">;
};

export function createActivityExtension(deps: ActivityTools) {
  return defineExtension({
    name: ACTIVITY_EXTENSION_NAME,
    sections: [section("activity", () => PROMPT)],
    tools: [
      defineTool({
        name: "log_activity",
        description:
          "Add one concise Markdown summary to the user's Activity history for this task or workflow. This does not send a Chat message or end your run.",
        parameters: Type.Object({
          level: activityLevelParameter(LEVEL_GUIDE),
          text: Type.String({
            minLength: 1,
            maxLength: ACTIVITY_TEXT_MAX_LENGTH,
            description: "A concise Markdown summary of the outcome.",
          }),
        }),
        replay: "safe",
        execute: async (args, api, context) => {
          const result = deps.activity.append({
            level: args.level,
            text: args.text,
            sourceId: await toolSourceId(api, "activity", context),
          });
          return result.isErr()
            ? errorResult(result.error.data.message)
            : textResult(`Logged activity ${result.value.id}.`);
        },
      }),
      defineTool({
        name: "activity_search",
        description:
          "Search the user's Activity history at all levels, including verbose entries. Returns the best matches first.",
        parameters: Type.Object({
          query: Type.String({
            minLength: 1,
            maxLength: ACTIVITY_SEARCH_MAX_LENGTH,
            description:
              "Words to look for. An entry matches when it contains any of them. Single characters are ignored when the query has longer words.",
          }),
          minLevel: Type.Optional(
            activityLevelParameter(
              "Return only entries at this level or higher. Levels from low to high: verbose, info, warning, failure. Omit to search all levels.",
            ),
          ),
          limit: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: SEARCH_LIMIT_MAX,
              default: SEARCH_LIMIT_DEFAULT,
            }),
          ),
        }),
        replay: "safe",
        execute: (args) => {
          const entries = deps.activity.search({
            text: args.query,
            minLevel: args.minLevel,
            limit: args.limit ?? SEARCH_LIMIT_DEFAULT,
          });
          return Promise.resolve(
            textResult(
              entries.length === 0
                ? "No activity found. Try other words or a lower minimum level."
                : entries.map(formatActivity).join("\n\n"),
            ),
          );
        },
      }),
    ],
  });
}

function formatActivity(activity: ActivityDto): string {
  const body =
    activity.text.length > SEARCH_TEXT_MAX_LENGTH
      ? `${activity.text.slice(0, SEARCH_TEXT_MAX_LENGTH)} [cut; ${String(activity.text.length)} characters in total]`
      : activity.text;
  return `[${formatLocalTime(activity.createdAt)}] [${activity.level}] (${activity.id}) ${body}`;
}

function textResult(text: string): ToolExecutionResult {
  return { output: [{ type: "text", text }] };
}

function errorResult(text: string): ToolExecutionResult {
  return { isError: true, output: [{ type: "text", text }] };
}
