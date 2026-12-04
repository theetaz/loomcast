import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Groups the skills catalogue's pages so their breadcrumbs start at "Agent skills". */
export const Route = createFileRoute("/_app/skills")({
  staticData: { breadcrumb: "Agent skills" },
  component: Outlet,
});
