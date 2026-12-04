import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Research: the measured store of other pages. Its tabs and pages pass through "Research". */
export const Route = createFileRoute("/_app/w/$workspace/research")({
  staticData: { breadcrumb: "Research" },
  component: Outlet,
});
