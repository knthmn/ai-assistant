import { defineExtension, section } from "@earendil-works/pi-durable";

import { INSTRUCTIONS_MAX_LENGTH } from "@/definitions/instructions.defn";
import type { InstructionsService } from "@/server/services/InstructionsService";

const PREAMBLE = [
  "The user wrote these instructions for you in the app. Follow them. They can change how you work and how you reply, but they do not change the rules in the other sections, such as the secrets rules.",
  "If you are a subagent, instructions about chat messages and reply style do not apply to your report.",
].join("\n");

export function createInstructionsExtension(deps: {
  instructions: Pick<InstructionsService, "get">;
}) {
  return defineExtension({
    name: "instructions",
    sections: [
      section("user-instructions", () => {
        const result = deps.instructions.get();
        if (result.isErr()) {
          throw new Error("Could not read the user's instructions");
        }
        const text = result.value.text.slice(0, INSTRUCTIONS_MAX_LENGTH);
        return text === "" ? undefined : `${PREAMBLE}\n\n${text}`;
      }),
    ],
  });
}
