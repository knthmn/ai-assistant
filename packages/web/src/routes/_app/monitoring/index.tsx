import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/monitoring/")({
  beforeLoad: () => {
    redirect({ to: "/monitoring/activity", replace: true, throw: true });
  },
});
