import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { NotesSection } from "../-behavior/NotesSection";

export const Route = createFileRoute("/_app/behavior/notes")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Notes · Behavior · AI Assistant`) }],
  }),
  component: NotesSection,
});
