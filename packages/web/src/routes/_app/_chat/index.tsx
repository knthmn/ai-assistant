import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

export const Route = createFileRoute("/_app/_chat/")({
  validateSearch: z.object({ message: z.uuid().toLowerCase().optional() }),
});
