import type { Workspace } from "@loomcast/contracts";
import { isActiveIdeaRunStatus } from "@loomcast/contracts";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { type SectionTab, SectionTabs } from "@/components/SectionTabs";
import { ideasQueryOptions } from "../ideas/queries";
import { type ResearchTab, researchTabPath } from "../links";
import { NicheLine } from "../niche/NicheLine";
import {
  activeTaskCount,
  researchPagesQueryOptions,
  researchTasksQueryOptions,
  trackedPages,
} from "../queries";
import { OverBudgetBanner } from "../settings/Budgets";
import { useResearchLive } from "../use-research-live";

/** The tabs' counts: tracked pages, their listed posts, and tasks on their way. */
function useTabCounts(workspaceId: string) {
  const pages = useQuery(researchPagesQueryOptions(workspaceId));
  const tasks = useQuery(researchTasksQueryOptions(workspaceId));
  const ideas = useQuery(ideasQueryOptions(workspaceId));
  const tracked = pages.data ? trackedPages(pages.data.items) : null;
  const ideasRun = ideas.data?.run;
  return {
    ideas: ideas.data
      ? ideasRun && isActiveIdeaRunStatus(ideasRun.status) && ideas.data.ideas.length === 0
        ? null
        : ideas.data.ideas.filter((idea) => idea.status === "new" || idea.status === "shortlisted")
            .length
      : null,
    pages: tracked ? tracked.length : null,
    posts: tracked ? tracked.reduce((sum, page) => sum + page.postCount, 0) : null,
    activity: tasks.data ? activeTaskCount(tasks.data.items) : null,
  };
}

/**
 * The top of every Research tab: the h1, the niche line with its Edit, the page's actions, the
 * line tabs Ideas, Landscape, Pages, Posts and Activity, and the over-budget banner when a budget is
 * used up. `children` is the open tab. The posts list uses it too, with `tab="posts"`.
 */
export function ResearchShell({
  workspace,
  tab,
  description,
  actions,
  children,
}: {
  workspace: Pick<Workspace, "id" | "slug">;
  tab: ResearchTab;
  /** The line under the title, in place of the niche line. */
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  useResearchLive(workspace.id);
  const counts = useTabCounts(workspace.id);
  const tabs: SectionTab[] = [
    { value: "ideas", label: "Ideas", count: counts.ideas },
    { value: "landscape", label: "Landscape" },
    { value: "pages", label: "Pages", count: counts.pages },
    { value: "posts", label: "Posts", count: counts.posts },
    { value: "activity", label: "Activity", count: counts.activity },
  ];
  const open = (value: string) => {
    if (value === tab) return;
    void navigate({ href: researchTabPath(workspace.slug, value as ResearchTab) });
  };
  return (
    <>
      <PageHeader
        title="Research"
        description={description ?? <NicheLine workspaceId={workspace.id} />}
        actions={actions}
      />
      <SectionTabs label="Research views" tabs={tabs} value={tab} onValueChange={open}>
        <OverBudgetBanner workspaceId={workspace.id} />
        {children}
      </SectionTabs>
    </>
  );
}
