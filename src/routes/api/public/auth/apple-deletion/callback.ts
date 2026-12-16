import { appleDeletionEnabled } from "@/lib/apple-deletion-gate.server";
import { createFileRoute } from "@tanstack/react-router";
import { handleAppleDeletionCallback } from "@/lib/apple-deletion-prerequisites.server";

export const Route = createFileRoute("/api/public/auth/apple-deletion/callback")({
  server: {
    handlers: {
      POST: ({ request }) =>
        handleAppleDeletionCallback(request, process.env, undefined, appleDeletionEnabled()),
    },
  },
});
