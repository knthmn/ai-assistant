import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/memory/")({
  beforeLoad: () => {
    redirect({ to: "/memory/notes", replace: true, throw: true });
  },
});
