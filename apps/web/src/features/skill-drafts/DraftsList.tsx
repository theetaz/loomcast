import type { SkillDraftStatus, SkillDraftSummary, Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FilePenLineIcon, FilterXIcon } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { RelativeTime } from "@/components/RelativeTime";
import { ProjectCrumb } from "@/features/studio-projects/ProjectCrumb";
import {
  fileCount,
  formatBytes,
  SKILL_DRAFT_FILTER_LABELS,
  SKILL_DRAFT_FILTERS,
  SKILL_DRAFT_STATUS_LABELS,
  SKILL_DRAFT_STATUS_TONES,
  type SkillDraftFilter,
} from "./format";
import { skillDraftsQueryOptions, useSkillDraftsLive } from "./queries";
import { SkillsSectionNav } from "./SkillsSectionNav";

/** A draft's status as a dot in its tone and the word for it. */
export function DraftStatus({ status }: { status: SkillDraftStatus }) {
  return (
    <span
      data-draft-status={status}
      className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm text-text-2"
    >
      <StatusDot tone={SKILL_DRAFT_STATUS_TONES[status]} />
      {SKILL_DRAFT_STATUS_LABELS[status]}
    </span>
  );
}

/**
 * Studio > Skills > Drafts: the skills drafted in this workspace, newest change first. Discarded
 * drafts stay out unless the filter asks for them. `dialog` is the "Create a skill" dialog when the
 * address opens it.
 */
export function DraftsList({
  workspace,
  filter,
  onFilterChange,
  dialog,
}: {
  workspace: Pick<Workspace, "id" | "slug" | "status">;
  filter: SkillDraftFilter;
  onFilterChange: (filter: SkillDraftFilter) => void;
  dialog?: ReactNode;
}) {
  useSkillDraftsLive();
  const status = filter === "live" ? null : filter;
  const query = useQuery(skillDraftsQueryOptions(workspace.id, status));
  const drafts = query.data ?? [];

  return (
    <>
      <PageHeader
        title="Skills"
        description="Skills drafted from a project's analysis wait here for review. Only a person publishes one."
      />
      <SkillsSectionNav workspace={workspace} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Select value={filter} onValueChange={(value) => onFilterChange(value as SkillDraftFilter)}>
          <SelectTrigger aria-label="Status" className="w-auto min-w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SKILL_DRAFT_FILTERS.map((value) => (
              <SelectItem key={value} value={value}>
                {SKILL_DRAFT_FILTER_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {query.isPending ? (
        <DraftsSkeleton />
      ) : query.isError ? (
        <ErrorState
          title="Couldn't load the drafts"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : drafts.length === 0 ? (
        filter === "live" ? (
          <EmptyState
            icon={FilePenLineIcon}
            title="No skill drafts yet"
            description="Open a project with an analysis and choose Create a skill from this analysis. An agent drafts the files; you review them here."
            action={
              <Button asChild variant="outline">
                <Link to="/w/$workspace/studio/projects" params={{ workspace: workspace.slug }}>
                  Open projects
                </Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={FilterXIcon}
            title={`No ${SKILL_DRAFT_FILTER_LABELS[filter].toLowerCase()} drafts`}
            action={
              <Button variant="outline" onClick={() => onFilterChange("live")}>
                Show all drafts
              </Button>
            }
          />
        )
      ) : (
        <DraftsTable drafts={drafts} workspaceSlug={workspace.slug} />
      )}
      {dialog}
    </>
  );
}

function DraftsTable({
  drafts,
  workspaceSlug,
}: {
  drafts: readonly SkillDraftSummary[];
  workspaceSlug: string;
}) {
  return (
    <div className="overflow-hidden rounded-xl bg-card shadow-card">
      <Table className="table-fixed text-left">
        <caption className="sr-only">Skill drafts</caption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col">Draft</TableHead>
            <TableHead scope="col" className="w-40">
              Status
            </TableHead>
            <TableHead scope="col" className="hidden w-56 lg:table-cell">
              From
            </TableHead>
            <TableHead scope="col" className="hidden w-32 md:table-cell">
              Files
            </TableHead>
            <TableHead scope="col" className="hidden w-24 text-right sm:table-cell">
              Changed
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {drafts.map((draft) => (
            <TableRow
              key={draft.id}
              data-draft={draft.name}
              className="relative has-[a[data-row-link]:focus-visible]:bg-muted/50"
            >
              <TableCell className="whitespace-normal py-3">
                <Link
                  to="/w/$workspace/studio/skills/drafts/$draftId"
                  params={{ workspace: workspaceSlug, draftId: draft.id }}
                  data-row-link=""
                  className="block truncate font-medium font-mono text-foreground text-sm outline-none after:absolute after:inset-0 after:content-['']"
                >
                  {draft.name}
                </Link>
                {draft.publishedSkill ? (
                  <p className="text-muted-foreground text-xs tabular-nums">
                    Published as v{draft.publishedSkill.version}
                  </p>
                ) : null}
              </TableCell>
              <TableCell>
                <DraftStatus status={draft.status} />
              </TableCell>
              <TableCell className="hidden truncate text-sm text-text-2 lg:table-cell">
                <DraftOrigin draft={draft} workspaceSlug={workspaceSlug} />
              </TableCell>
              <TableCell className="hidden text-sm text-text-2 tabular-nums md:table-cell">
                {draft.fileCount === 0
                  ? "None yet"
                  : `${fileCount(draft.fileCount)} · ${formatBytes(draft.bytes)}`}
              </TableCell>
              <TableCell className="hidden text-right text-muted-foreground text-sm sm:table-cell">
                <RelativeTime value={draft.updatedAt} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Where a draft came from: its project, or the published skill it forks. */
export function DraftOrigin({
  draft,
  workspaceSlug,
}: {
  draft: Pick<SkillDraftSummary, "studioProjectId" | "basedOn">;
  workspaceSlug: string;
}) {
  if (draft.basedOn) {
    return (
      <span className="font-mono">
        Fork of {draft.basedOn.name}
        {draft.basedOn.version === null ? "" : ` v${draft.basedOn.version}`}
      </span>
    );
  }
  if (draft.studioProjectId === null) return <>A deleted project</>;
  return (
    <Link
      to="/w/$workspace/studio/projects/$projectId"
      params={{ workspace: workspaceSlug, projectId: draft.studioProjectId }}
      // Above the row's stretched link.
      className="relative z-10 rounded-sm underline decoration-border underline-offset-2 outline-none hover:text-foreground hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ProjectCrumb id={draft.studioProjectId} />
    </Link>
  );
}

/** Rows the size of the table's, while the drafts load. */
function DraftsSkeleton() {
  return (
    <div
      aria-busy="true"
      className="flex flex-col gap-4 rounded-xl bg-card p-(--card-pad) shadow-card"
    >
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex h-9 items-center gap-4">
          <Skeleton className="h-3.5 w-56" />
          <Skeleton className="ml-auto h-3 w-24" />
        </div>
      ))}
    </div>
  );
}
