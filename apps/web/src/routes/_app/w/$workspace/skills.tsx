import { createFileRoute, redirect } from "@tanstack/react-router";
import { oldSkillsTarget } from "@/features/skills/scope";

/**
 * The old Skills & tools tab, split into Studio's two catalogues: a `#tool-…` link opens Tools
 * with its hash, anything else Skills.
 */
export const Route = createFileRoute("/_app/w/$workspace/skills")({
  beforeLoad: ({ params, location }) => {
    throw redirect({ href: oldSkillsTarget(params.workspace, location.hash), replace: true });
  },
});
