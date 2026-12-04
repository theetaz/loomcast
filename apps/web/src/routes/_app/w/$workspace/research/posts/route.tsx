import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Groups the research post pages so their breadcrumbs pass through "Posts". */
export const Route = createFileRoute("/_app/w/$workspace/research/posts")({
  staticData: { breadcrumb: "Posts" },
  component: Outlet,
});
