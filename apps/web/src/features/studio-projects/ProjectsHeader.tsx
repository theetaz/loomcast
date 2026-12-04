import type { Workspace } from "@loomcast/contracts";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { SectionTabs } from "@/components/SectionTabs";

/** What Projects holds, under its title. */
export const PROJECTS_DESCRIPTION = "Production from a base idea to a scheduled post.";

export type ProjectsHeaderTab = "projects" | "board";

const TABS = [
  { value: "projects", label: "Projects" },
  { value: "board", label: "Board" },
] as const;

/**
 * The top of Studio > Projects: the h1, what it holds, the page's actions, and the two views of
 * the same work as tabs. "Projects" is the list at `/studio/projects`; "Board" is the Production
 * board at its old address, `/production`. `children` is the open view.
 */
export function ProjectsHeader({
  workspace,
  tab,
  actions,
  children,
}: {
  workspace: Pick<Workspace, "slug">;
  tab: ProjectsHeaderTab;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const open = (value: string) => {
    if (value === tab) return;
    const params = { workspace: workspace.slug };
    void navigate(
      value === "board"
        ? { to: "/w/$workspace/production", params }
        : { to: "/w/$workspace/studio/projects", params },
    );
  };
  return (
    <>
      <PageHeader title="Projects" description={PROJECTS_DESCRIPTION} actions={actions} />
      <SectionTabs label="Projects views" tabs={TABS} value={tab} onValueChange={open}>
        {children}
      </SectionTabs>
    </>
  );
}
