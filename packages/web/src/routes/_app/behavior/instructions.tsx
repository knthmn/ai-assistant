import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { InstructionsSection } from "../-behavior/InstructionsSection";

export const Route = createFileRoute("/_app/behavior/instructions")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Instructions · Behavior · AI Assistant`) }],
  }),
  component: InstructionsSection,
});
