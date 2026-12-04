import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Groups the pages list and each page's profile so their breadcrumbs pass through "Pages". */
export const Route = createFileRoute("/_app/w/$workspace/research/pages")({
  staticData: { breadcrumb: "Pages" },
  component: Outlet,
});
