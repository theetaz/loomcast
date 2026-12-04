import type { SkillDraft, Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileXIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { PageHeader } from "@/components/PageHeader";
import { RelativeTime } from "@/components/RelativeTime";
import { sortSkillFiles } from "@/features/skills/queries";
import { isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import { DraftOrigin, DraftStatus } from "./DraftsList";
import { skillDraftQueryOptions, useSkillDraftsLive } from "./queries";

export interface DraftPageProps {
  workspace: Workspace;
  /** Null when the address holds no valid id: the page says the draft is not found. */
  draftId: string | null;
}

/** A skill draft's page: loading, not found and error states, then the draft. */
export function DraftPage({ workspace, draftId }: DraftPageProps) {
  useSkillDraftsLive();
  const query = useQuery({ ...skillDraftQueryOptions(draftId ?? ""), enabled: draftId !== null });
  useTitle(query.data ? `${query.data.name} · Skill draft · ${workspace.name}` : workspace.name);

  if (draftId === null || isApiError(query.error, 404)) {
    return <DraftNotFound workspaceSlug={workspace.slug} />;
  }
  if (query.isError && !query.data) {
    return (
      <PageState>
        <ErrorState
          title="Couldn't load this draft"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </PageState>
    );
  }
  if (!query.data) return <DraftPageSkeleton />;
  return <DraftView workspace={workspace} draft={query.data} />;
}

function DraftView({ workspace, draft }: { workspace: Workspace; draft: SkillDraft }) {
  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <PageHeader
        title={<span className="font-mono">{draft.name}</span>}
        description={<DraftMeta draft={draft} workspaceSlug={workspace.slug} />}
      />
      <DraftFilesView draft={draft} />
    </div>
  );
}

/** "Ready to review · saved 4m · from <project>": what the draft is and where it came from. */
export function DraftMeta({
  draft,
  workspaceSlug,
  extra,
}: {
  draft: SkillDraft;
  workspaceSlug: string;
  extra?: ReactNode;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <DraftStatus status={draft.status} />
      <span aria-hidden="true">·</span>
      <span>
        saved <RelativeTime value={draft.updatedAt} format="relative" />
      </span>
      {extra}
      <span aria-hidden="true">·</span>
      <span className="min-w-0 truncate">
        from <DraftOrigin draft={draft} workspaceSlug={workspaceSlug} />
      </span>
    </span>
  );
}

/** The draft's files, read only: a list beside the open file. */
function DraftFilesView({ draft }: { draft: SkillDraft }) {
  const files = sortSkillFiles(draft.files);
  const [open, setOpen] = useState(files[0]?.path ?? null);
  const file = files.find((entry) => entry.path === open) ?? files[0];
  if (!file) {
    return (
      <p className="rounded-xl bg-card p-(--card-pad) text-muted-foreground text-sm shadow-card">
        No files yet.
      </p>
    );
  }
  return (
    <div className="grid items-stretch gap-(--grid-gap) md:grid-cols-[14rem_minmax(0,1fr)]">
      <ul aria-label="Files" className="h-full rounded-xl bg-card py-2 shadow-card">
        {files.map((entry) => (
          <li key={entry.path}>
            <button
              type="button"
              aria-current={entry.path === file.path ? "true" : undefined}
              onClick={() => setOpen(entry.path)}
              className="w-full truncate px-(--card-pad) py-1.5 text-left font-mono text-sm text-text-2 aria-[current=true]:bg-muted aria-[current=true]:text-foreground"
            >
              {entry.path}
            </button>
          </li>
        ))}
      </ul>
      <pre className="h-full min-h-[32rem] overflow-auto whitespace-pre-wrap rounded-xl bg-card p-(--card-pad) font-mono text-sm shadow-card">
        {file.content}
      </pre>
    </div>
  );
}

function DraftNotFound({ workspaceSlug }: { workspaceSlug: string }) {
  return (
    <PageState>
      <h1 className="sr-only">Draft not found</h1>
      <EmptyState
        icon={FileXIcon}
        title="Draft not found"
        description="It may have been removed, or the link points somewhere else."
        action={
          <Button asChild variant="outline">
            <Link to="/w/$workspace/studio/skills/drafts" params={{ workspace: workspaceSlug }}>
              All drafts
            </Link>
          </Button>
        }
      />
    </PageState>
  );
}

/** The page's placeholder: the header and the three cards, at their loaded sizes. */
export function DraftPageSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-(--grid-gap)">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-80 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <Skeleton className="h-[32rem] w-full rounded-xl" />
    </div>
  );
}
