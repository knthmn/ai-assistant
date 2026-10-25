import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { SkillsSection } from "../-behavior/SkillsSection";

export const Route = createFileRoute("/_app/behavior/skills")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Skills · Behavior · AI Assistant`) }],
  }),
  component: SkillsSection,
});
