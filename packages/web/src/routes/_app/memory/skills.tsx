import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { SkillsSection } from "../-memory/SkillsSection";

export const Route = createFileRoute("/_app/memory/skills")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Skills · Memory · AI Assistant`) }],
  }),
  component: SkillsSection,
});
