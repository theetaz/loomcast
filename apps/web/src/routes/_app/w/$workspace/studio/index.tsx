import { createFileRoute, redirect } from "@tanstack/react-router";

/** Studio opens on its Projects. */
export const Route = createFileRoute("/_app/w/$workspace/studio/")({
  beforeLoad: ({ params }) => {
    throw redirect({ href: `/w/${params.workspace}/studio/projects`, replace: true });
  },
});
