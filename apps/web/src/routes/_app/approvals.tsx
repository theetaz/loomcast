import { createFileRoute } from "@tanstack/react-router";
import { redirectIntoWorkspace } from "@/features/workspace/legacy";

/** Moved into each workspace and joined Review: opens `/w/<workspace>/review`. */
export const Route = createFileRoute("/_app/approvals")({
  beforeLoad: ({ context, location }) =>
    redirectIntoWorkspace(
      context.queryClient,
      location,
      "/review",
      (location.search as { workspace?: unknown }).workspace as string | undefined,
    ),
});
