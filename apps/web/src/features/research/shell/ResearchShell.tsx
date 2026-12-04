import type { Workspace } from "@loomcast/contracts";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { type SectionTab, SectionTabs } from "@/components/SectionTabs";
import { type ResearchTab, researchTabPath } from "../links";
import {
  activeTaskCount,
  researchPagesQueryOptions,
  researchTasksQueryOptions,
  trackedPages,
} from "../queries";

/** What Research holds, under its title until the workspace names its niche. */
export const RESEARCH_DESCRIPTION =
  "Pages worth learning from: what they post, when, and which posts break out.";

/** The tabs' counts: tracked pages, their listed posts, and tasks on their way. */
function useTabCounts(workspaceId: string) {
  const pages = useQuery(researchPagesQueryOptions(workspaceId));
  const tasks = useQuery(researchTasksQueryOptions(workspaceId));
  const tracked = pages.data ? trackedPages(pages.data.items) : null;
  return {
    pages: tracked ? tracked.length : null,
    posts: tracked ? tracked.reduce((sum, page) => sum + page.postCount, 0) : null,
    activity: tasks.data ? activeTaskCount(tasks.data.items) : null,
  };
}

/**
 * The top of every Research tab: the h1, the niche line (or what Research holds), the page's
 * actions, and the line tabs Landscape, Pages, Posts and Activity. `children` is the open tab.
 * The posts list uses it too, with `tab="posts"`.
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
  /** The line under the title; the niche line on Landscape. */
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const counts = useTabCounts(workspace.id);
  const tabs: SectionTab[] = [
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
        description={description ?? RESEARCH_DESCRIPTION}
        actions={actions}
      />
      <SectionTabs label="Research views" tabs={tabs} value={tab} onValueChange={open}>
        {children}
      </SectionTabs>
    </>
  );
}
