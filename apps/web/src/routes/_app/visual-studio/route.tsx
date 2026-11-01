import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Groups the Visual Studio's pages so their breadcrumbs start at "Visual Studio". */
export const Route = createFileRoute("/_app/visual-studio")({
  staticData: { breadcrumb: "Visual Studio" },
  component: Outlet,
});
