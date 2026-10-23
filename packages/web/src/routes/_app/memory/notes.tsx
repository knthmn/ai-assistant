import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { MemorySection } from "../-memory/MemorySection";

export const Route = createFileRoute("/_app/memory/notes")({
  head: () => ({
    meta: [{ title: getI18n()._(msg`Notes · Memory · AI Assistant`) }],
  }),
  component: MemorySection,
});
