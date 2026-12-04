import {
  COMPETITOR_NOTES_MAX_LENGTH,
  type Competitor,
  type CompetitorScan,
  type Workspace,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Textarea } from "@loomcast/ui/components/textarea";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ExternalLinkIcon,
  PencilIcon,
  RadarIcon,
  Trash2Icon,
  UserXIcon,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { PlatformTile, platformLabel } from "@/features/channels/platforms";
import { errorMessage, isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import { DeleteCompetitorDialog } from "./ConfirmDialogs";
import {
  competitorQueryOptions,
  competitorScansQueryOptions,
  isActiveScan,
  useUpdateCompetitorNotes,
} from "./queries";
import { ScanDialog } from "./ScanDialog";
import {
  accountFacts,
  analysedCount,
  competitorName,
  ScanStatusPill,
  SOURCE_LABELS,
} from "./status";

export const backLink = cn(
  "inline-flex w-fit items-center gap-1 rounded-sm text-control text-muted-foreground outline-none",
  "hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
);

/** One competitor: who it is, the notes on it, and its scans. */
export function CompetitorPage({
  workspace,
  workspaceParam,
  competitorId,
}: {
  workspace: Workspace;
  workspaceParam: string;
  competitorId: string;
}) {
  const query = useQuery(competitorQueryOptions(competitorId));
  const competitor = query.data && query.data.workspaceId === workspace.id ? query.data : null;
  useTitle(competitor ? `${competitorName(competitor)} · ${workspace.name}` : "Competitor");

  const back = (
    <Link
      to="/w/$workspace/competitors"
      params={{ workspace: workspaceParam }}
      className={backLink}
    >
      <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
      Competitors
    </Link>
  );

  if (query.isPending) {
    return (
      <div aria-hidden="true" className="flex flex-col gap-4">
        <Skeleton className="h-4 w-24" />
        <div className="flex items-center gap-3">
          <Skeleton className="size-9 rounded-md" />
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-56" />
          </div>
        </div>
        <Skeleton className="h-40 rounded-lg" />
      </div>
    );
  }

  if (query.isError && !isApiError(query.error, 404)) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorState
          title="Couldn't load this competitor"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  }

  if (!competitor) {
    return (
      <EmptyState
        icon={UserXIcon}
        title="Competitor not found"
        description="The workspace may have stopped following it, or the link points somewhere else."
        action={
          <Button asChild variant="outline">
            <Link to="/w/$workspace/competitors" params={{ workspace: workspaceParam }}>
              All competitors
            </Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      {back}
      <CompetitorHeader
        competitor={competitor}
        workspace={workspace}
        workspaceParam={workspaceParam}
      />
      <NotesCard competitor={competitor} />
      <ScansSection competitor={competitor} workspaceParam={workspaceParam} />
    </div>
  );
}

function CompetitorHeader({
  competitor,
  workspace,
  workspaceParam,
}: {
  competitor: Competitor;
  workspace: Workspace;
  workspaceParam: string;
}) {
  const navigate = useNavigate();
  const facts = accountFacts(competitor.account);
  const name = competitorName(competitor);
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <PlatformTile platform={competitor.platform} className="mt-0.5 size-10 text-sm" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-display break-words">
            <a
              href={competitor.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex max-w-full items-center gap-1.5 rounded-sm outline-none underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="truncate">{name}</span>
              <ExternalLinkIcon aria-hidden="true" className="size-4 shrink-0 text-text-3" />
              <span className="sr-only">(opens the profile in a new tab)</span>
            </a>
          </h1>
          <p className="text-base text-muted-foreground">
            {[platformLabel(competitor.platform), competitor.account.displayName, ...facts]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {workspace.status === "active" ? (
          <ScanDialog competitor={competitor} workspaceParam={workspaceParam}>
            <Button>
              <RadarIcon aria-hidden="true" />
              Scan
            </Button>
          </ScanDialog>
        ) : null}
        <DeleteCompetitorDialog
          competitor={competitor}
          onDeleted={() =>
            void navigate({
              to: "/w/$workspace/competitors",
              params: { workspace: workspaceParam },
              replace: true,
            })
          }
        >
          <Button variant="outline">
            <Trash2Icon aria-hidden="true" />
            Remove
          </Button>
        </DeleteCompetitorDialog>
      </div>
    </header>
  );
}

function NotesCard({ competitor }: { competitor: Competitor }) {
  const update = useUpdateCompetitorNotes(competitor.id);
  const [draft, setDraft] = useState<string | null>(null);
  const editing = draft !== null;

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft === null || update.isPending) return;
    const notes = draft.trim();
    update.mutate(notes ? notes : null, { onSuccess: () => setDraft(null) });
  };

  return (
    <SectionCard
      title="Notes"
      contentClassName="flex flex-col gap-2"
      action={
        editing ? undefined : (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              update.reset();
              setDraft(competitor.notes ?? "");
            }}
          >
            <PencilIcon aria-hidden="true" />
            Edit notes
          </Button>
        )
      }
    >
      {editing ? (
        <form noValidate onSubmit={save} className="flex flex-col gap-2">
          <Textarea
            aria-label="Notes"
            value={draft}
            maxLength={COMPETITOR_NOTES_MAX_LENGTH}
            rows={3}
            autoFocus
            placeholder="Why this profile is worth following"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setDraft(null);
              }
            }}
          />
          {update.error ? (
            <p role="alert" className="text-small text-destructive">
              {errorMessage(update.error, "Couldn't save the notes. Try again.")}
            </p>
          ) : null}
          <div className="flex justify-end gap-1.5">
            <Button type="button" variant="outline" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={update.isPending}>
              <ButtonLabel labels={["Save notes", "Saving…"]}>
                {update.isPending ? "Saving…" : "Save notes"}
              </ButtonLabel>
            </Button>
          </div>
        </form>
      ) : competitor.notes ? (
        <p className="whitespace-pre-line break-words text-body text-foreground">
          {competitor.notes}
        </p>
      ) : (
        <p className="text-muted-foreground text-sm">
          No notes yet. Write down why this profile is worth following.
        </p>
      )}
    </SectionCard>
  );
}

function ScansSection({
  competitor,
  workspaceParam,
}: {
  competitor: Competitor;
  workspaceParam: string;
}) {
  const query = useQuery(competitorScansQueryOptions(competitor.id));
  const scans = query.data?.items ?? [];

  return (
    <SectionCard
      title="Scans"
      note={query.isSuccess ? <span className="tabular-nums">{scans.length}</span> : undefined}
      flush
    >
      <div>
        {query.isPending ? (
          <div aria-hidden="true" className="flex flex-col gap-2 px-(--card-pad) py-3">
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        ) : query.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load the scans"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : scans.length === 0 ? (
          <EmptyState
            size="compact"
            icon={RadarIcon}
            title="Not scanned yet"
            description={
              competitor.platform === "instagram"
                ? "Scan to analyse the most viewed Reels, or the videos you paste."
                : `Scan with links to the ${platformLabel(competitor.platform)} videos you want analysed.`
            }
          />
        ) : (
          <ul aria-label={`Scans of ${competitorName(competitor)}`}>
            {scans.map((scan) => (
              <ScanRow
                key={scan.id}
                scan={scan}
                competitor={competitor}
                workspaceParam={workspaceParam}
              />
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}

function ScanRow({
  scan,
  competitor,
  workspaceParam,
}: {
  scan: CompetitorScan;
  competitor: Competitor;
  workspaceParam: string;
}) {
  const active = isActiveScan(scan.status);
  return (
    <li className="border-divider border-t">
      <Link
        to="/w/$workspace/competitors/$competitorId/scans/$scanId"
        params={{ workspace: workspaceParam, competitorId: competitor.id, scanId: scan.id }}
        className={cn(
          "flex min-h-12 items-center gap-3 px-(--card-pad) py-2.5 outline-none transition-colors",
          "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        )}
      >
        {/* As wide as the widest status ("Writing report"), so the text after it holds still
            as a running scan moves through its states. */}
        <ScanStatusPill status={scan.status} className="min-w-28" />
        <span className="min-w-0 flex-1 truncate text-body text-foreground tnum">
          {SOURCE_LABELS[scan.source]} · {scan.videoCount}{" "}
          {scan.videoCount === 1 ? "video" : "videos"}
          {active ? (
            <span className="text-muted-foreground">
              {" "}
              · {analysedCount(scan)} of {scan.videoCount} analysed
            </span>
          ) : null}
        </span>
        <RelativeTime
          value={scan.createdAt}
          format="relative"
          className="shrink-0 text-muted-foreground text-sm"
        />
      </Link>
    </li>
  );
}
