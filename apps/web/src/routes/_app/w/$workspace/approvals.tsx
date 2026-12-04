import { createFileRoute, redirect } from "@tanstack/react-router";

/** Approvals joined the Review page: its old address opens Review. */
export const Route = createFileRoute("/_app/w/$workspace/approvals")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/w/$workspace/review", params, replace: true });
  },
});
