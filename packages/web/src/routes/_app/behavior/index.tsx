import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/behavior/")({
  beforeLoad: () => {
    redirect({ to: "/behavior/instructions", replace: true, throw: true });
  },
});
