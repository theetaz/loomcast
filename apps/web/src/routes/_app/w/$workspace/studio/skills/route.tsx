import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Groups the workspace's skill pages so their breadcrumbs pass through "Skills". */
export const Route = createFileRoute("/_app/w/$workspace/studio/skills")({
  staticData: { breadcrumb: "Skills" },
  component: Outlet,
});
