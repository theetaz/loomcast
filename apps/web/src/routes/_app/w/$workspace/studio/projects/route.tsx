import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Groups the project pages so their breadcrumbs pass through "Projects". */
export const Route = createFileRoute("/_app/w/$workspace/studio/projects")({
  staticData: { breadcrumb: "Projects" },
  component: Outlet,
});
