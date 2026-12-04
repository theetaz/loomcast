import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Groups a workspace's skill drafts so their breadcrumbs read Skills > Drafts. */
export const Route = createFileRoute("/_app/w/$workspace/studio/skills/drafts")({
  staticData: { breadcrumb: "Drafts" },
  component: Outlet,
});
