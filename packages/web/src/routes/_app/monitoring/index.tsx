import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/monitoring/")({
  beforeLoad: () => {
    redirect({ to: "/monitoring/overview", replace: true, throw: true });
  },
});
