import { createFileRoute, Outlet } from "@tanstack/react-router";

/** Studio: where content is made. Its pages carry their own breadcrumbs. */
export const Route = createFileRoute("/_app/w/$workspace/studio")({
  component: Outlet,
});
