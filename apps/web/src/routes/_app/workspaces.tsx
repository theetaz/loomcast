import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Groups the workspaces screens so their breadcrumbs start at "All workspaces". */
export const Route = createFileRoute("/_app/workspaces")({
  staticData: { breadcrumb: "All workspaces" },
  component: Outlet,
});
