import type { Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { useNavigate } from "@tanstack/react-router";
import { ImagePlusIcon, PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { SectionTabs } from "@/components/SectionTabs";
import { NewPostDialog } from "@/features/composer/NewPostDialog";
import { NewIdeaDialog } from "./NewIdeaDialog";

/** The tabs of Videos: three lenses on the same videos, each its own page. */
export const VIDEOS_TABS = [
  {
    value: "library",
    label: "All videos",
    to: "/w/$workspace/library",
    description: "Every video and post in this workspace, from first idea to published.",
  },
  {
    value: "production",
    label: "Production",
    to: "/w/$workspace/production",
    description: "Where each video is in the making, step by step, as its producer reports it.",
  },
  {
    value: "skills",
    label: "Skills & tools",
    to: "/w/$workspace/skills",
    description:
      "The skills and tools this workspace's videos were made with, as their producers report them.",
  },
] as const;

export type VideosTab = (typeof VIDEOS_TABS)[number]["value"];

/**
 * The header of Videos: the h1, a line about the open tab, New post and New idea (in an active
 * workspace, on every tab so the header holds still), and the tabs, above the tab's page.
 */
export function VideosHeader({
  workspace,
  tab,
  children,
}: {
  workspace: Pick<Workspace, "id" | "slug" | "status">;
  tab: VideosTab;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const open = VIDEOS_TABS.find((entry) => entry.value === tab) ?? VIDEOS_TABS[0];

  return (
    <>
      <PageHeader
        title="Videos"
        description={open.description}
        actions={
          workspace.status === "active" ? (
            <>
              <NewPostDialog workspaceId={workspace.id}>
                <Button variant="outline">
                  <ImagePlusIcon aria-hidden="true" />
                  New post
                </Button>
              </NewPostDialog>
              <NewIdeaDialog workspaceId={workspace.id}>
                <Button>
                  <PlusIcon aria-hidden="true" />
                  New idea
                </Button>
              </NewIdeaDialog>
            </>
          ) : null
        }
      />
      <SectionTabs
        label="Videos sections"
        tabs={VIDEOS_TABS}
        value={tab}
        onValueChange={(value) => {
          const next = VIDEOS_TABS.find((entry) => entry.value === value);
          if (next && next.value !== tab) {
            void navigate({ to: next.to, params: { workspace: workspace.slug } });
          }
        }}
      >
        {children}
      </SectionTabs>
    </>
  );
}
