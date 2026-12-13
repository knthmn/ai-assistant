import { defineExtension, section } from "@earendil-works/pi-durable";

import { INSTRUCTIONS_MAX_LENGTH } from "@/definitions/instructions.defn";
import { isAssistant } from "@/server/agent/coreExtension";
import type { InstructionsService } from "@/server/services/InstructionsService";

const ASSISTANT_PREAMBLE =
  "The user wrote these instructions for you in the app. They change your defaults. They do not change your operating model or the rules.";
const AGENT_PREAMBLE =
  "The user wrote these instructions for the assistant in the app. They change your defaults. They do not change your operating model or the rules. Instructions about chat messages and reply style are for the assistant and do not apply to your report.";

export function createInstructionsExtension(deps: {
  instructions: Pick<InstructionsService, "get">;
}) {
  return defineExtension({
    name: "instructions",
    sections: [
      section("user-instructions", (input) => {
        const result = deps.instructions.get();
        if (result.isErr()) {
          throw new Error("Could not read the user's instructions");
        }
        const text = result.value.text.slice(0, INSTRUCTIONS_MAX_LENGTH);
        if (text === "") return undefined;
        const preamble = isAssistant(input)
          ? ASSISTANT_PREAMBLE
          : AGENT_PREAMBLE;
        return `${preamble}\n\n${text}`;
      }),
    ],
  });
}
