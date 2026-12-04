import type { SkillDraft, StudioRun, StudioRunDevice, Workspace } from "@loomcast/contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@loomcast/ui/components/alert-dialog";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  FileXIcon,
  GitForkIcon,
  LaptopIcon,
  LoaderCircleIcon,
  MessageSquareTextIcon,
  RotateCwIcon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { PageHeader } from "@/components/PageHeader";
import { RelativeTime } from "@/components/RelativeTime";
import { runDetailQueryOptions, useCancelRun } from "@/features/studio-projects/queries";
import { useStudioLive } from "@/features/studio-projects/use-studio-live";
import { errorMessage, isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import { DRAFT_GRID_CLASSES, DraftReview } from "./DraftReview";
import { DraftOrigin, DraftStatus } from "./DraftsList";
import { PUBLISH_GLOBAL_NOTE, PublishDialog, useNextSkillVersion } from "./PublishDialog";
import {
  skillDraftKeys,
  skillDraftQueryOptions,
  useCreateSkillDraft,
  useDiscardSkillDraft,
  useSkillDraftsLive,
} from "./queries";
import { ReviseDialog, type ReviseMode } from "./ReviseDialog";

export interface DraftPageProps {
  workspace: Workspace;
  /** Null when the address holds no valid id: the page says the draft is not found. */
  draftId: string | null;
}

/** A skill draft's page: loading, not found and error states, then the draft. */
export function DraftPage({ workspace, draftId }: DraftPageProps) {
  useSkillDraftsLive();
  // The author run's progress, device and end arrive as studio run events.
  useStudioLive();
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
  const run = useQuery({
    ...runDetailQueryOptions(draft.runId ?? ""),
    enabled: draft.runId !== null,
  });
  const authorRun = run.data?.run ?? null;
  const canWrite = workspace.status === "active";
  const editable = canWrite && (draft.status === "ready" || draft.status === "failed");
  const [dirty, setDirty] = useState(false);
  const [revise, setRevise] = useState<ReviseMode | null>(null);
  const [publishing, setPublishing] = useState(false);
  const nextVersion = useNextSkillVersion(workspace.id, draft.name);

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <PageHeader
        title={<span className="break-all font-mono">{draft.name}</span>}
        description={<DraftMeta draft={draft} workspaceSlug={workspace.slug} run={authorRun} />}
        actions={
          <DraftActions
            workspace={workspace}
            draft={draft}
            run={authorRun}
            canWrite={canWrite}
            nextVersion={nextVersion}
            onRevise={setRevise}
            onPublish={() => setPublishing(true)}
          />
        }
      />
      {draft.status === "drafting" ? (
        <DraftingPanel run={authorRun} />
      ) : (
        <>
          <StatusBanner draft={draft} run={authorRun} workspaceSlug={workspace.slug} />
          {draft.files.length > 0 ? (
            <DraftReview
              key={draft.id}
              draft={draft}
              readOnly={!editable}
              onDirtyChange={setDirty}
            />
          ) : null}
        </>
      )}
      <ReviseDialog
        draftId={draft.id}
        mode={revise}
        dirty={dirty && draft.status !== "drafting"}
        onClose={() => setRevise(null)}
      />
      {draft.status === "ready" ? (
        <PublishDialog
          workspace={workspace}
          draft={draft}
          version={nextVersion}
          dirty={dirty}
          open={publishing}
          onOpenChange={setPublishing}
        />
      ) : null}
    </div>
  );
}

/** "Ready to review · saved 4 minutes ago · drafted by skill-author on Mac mini · from <project>". */
export function DraftMeta({
  draft,
  workspaceSlug,
  run,
}: {
  draft: SkillDraft;
  workspaceSlug: string;
  run: StudioRun | null;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <DraftStatus status={draft.status} />
      <Dot />
      <span>
        saved <RelativeTime value={draft.updatedAt} format="relative" />
      </span>
      {run ? (
        <>
          <Dot />
          <span className="inline-flex flex-wrap items-center gap-1.5">
            drafted by{" "}
            <span className="font-mono">
              {run.skill?.name ?? run.toolLabel}
              {run.skill?.version ? ` v${run.skill.version}` : ""}
            </span>
            {run.device ? (
              <>
                {" on "}
                <DeviceChip device={run.device} />
              </>
            ) : null}
          </span>
        </>
      ) : null}
      <Dot />
      <span className="min-w-0 truncate">
        from <DraftOrigin draft={draft} workspaceSlug={workspaceSlug} />
      </span>
    </span>
  );
}

function Dot() {
  return <span aria-hidden="true">·</span>;
}

/** The Mac that ran the author, as a chip with a laptop icon. */
export function DeviceChip({ device }: { device: StudioRunDevice }) {
  return (
    <span
      data-device-chip=""
      title={device.online ? `${device.name} is online` : `${device.name} is offline`}
      className="inline-flex h-5 items-center gap-1 rounded-md bg-secondary px-1.5 font-medium text-text-2 text-xs"
    >
      <LaptopIcon aria-hidden="true" className="size-3" />
      {device.name}
    </span>
  );
}

/** The page's actions for the draft's status. */
function DraftActions({
  workspace,
  draft,
  run,
  canWrite,
  nextVersion,
  onRevise,
  onPublish,
}: {
  workspace: Workspace;
  draft: SkillDraft;
  run: StudioRun | null;
  canWrite: boolean;
  nextVersion: number;
  onRevise: (mode: ReviseMode) => void;
  onPublish: () => void;
}) {
  if (!canWrite) return null;
  switch (draft.status) {
    case "drafting":
      return <CancelAuthorButton draft={draft} run={run} />;
    case "ready":
      return (
        <>
          <Button variant="outline" onClick={() => onRevise("changes")}>
            <MessageSquareTextIcon aria-hidden="true" />
            Ask for changes
          </Button>
          <DiscardButton workspaceSlug={workspace.slug} draft={draft} />
          <Button onClick={onPublish}>
            <UploadIcon aria-hidden="true" />
            Publish v{nextVersion}
          </Button>
        </>
      );
    case "failed":
      return (
        <>
          <Button variant="outline" onClick={() => onRevise("retry")}>
            <RotateCwIcon aria-hidden="true" />
            Try again
          </Button>
          <DiscardButton workspaceSlug={workspace.slug} draft={draft} />
        </>
      );
    case "published":
      return <ForkButton workspace={workspace} draft={draft} />;
    default:
      return null;
  }
}

/**
 * Starts a new draft from the version this draft published, under the same name (this
 * workspace's skill), so the next version is edited in the app too.
 */
function ForkButton({ workspace, draft }: { workspace: Workspace; draft: SkillDraft }) {
  const create = useCreateSkillDraft(workspace.id);
  const navigate = useNavigate();
  const published = draft.publishedSkill;
  if (!published) return null;
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="outline"
        disabled={create.isPending}
        onClick={() =>
          create.mutate(
            { name: published.name, basedOn: published },
            {
              onSuccess: (fork) =>
                void navigate({
                  to: "/w/$workspace/studio/skills/drafts/$draftId",
                  params: { workspace: workspace.slug, draftId: fork.id },
                }),
            },
          )
        }
      >
        <GitForkIcon aria-hidden="true" />
        <ButtonLabel labels={["Fork into a new draft", "Forking…"]}>
          {create.isPending ? "Forking…" : "Fork into a new draft"}
        </ButtonLabel>
      </Button>
      {create.isError ? (
        <p role="alert" className="max-w-72 text-right text-small text-destructive">
          {errorMessage(create.error, "Couldn't start a new draft.")}
        </p>
      ) : null}
    </div>
  );
}

/** Stops the author run; the draft then reads as failed and can be tried again or discarded. */
function CancelAuthorButton({ draft, run }: { draft: SkillDraft; run: StudioRun | null }) {
  const cancel = useCancelRun();
  const queryClient = useQueryClient();
  const active = run !== null && (run.status === "queued" || run.status === "running");
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="outline"
        disabled={!active || cancel.isPending}
        onClick={() => {
          if (!run) return;
          cancel.mutate(run.id, {
            onSuccess: () =>
              void queryClient.invalidateQueries({ queryKey: skillDraftKeys.detail(draft.id) }),
          });
        }}
      >
        <ButtonLabel labels={["Cancel", "Cancelling…"]}>
          {cancel.isPending ? "Cancelling…" : "Cancel"}
        </ButtonLabel>
      </Button>
      {cancel.isError ? (
        <p role="alert" className="text-small text-destructive">
          {errorMessage(cancel.error, "Couldn't cancel the run.")}
        </p>
      ) : null}
    </div>
  );
}

/** Discards the draft after a confirmation; it stays in the list under Discarded. */
function DiscardButton({ workspaceSlug, draft }: { workspaceSlug: string; draft: SkillDraft }) {
  const [open, setOpen] = useState(false);
  const discard = useDiscardSkillDraft(draft);
  const navigate = useNavigate();
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Discard
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(next) => (discard.isPending ? undefined : setOpen(next))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="min-w-0 break-words">
              Discard {draft.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              The draft stays in the list under Discarded, read only. Its name is free again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {discard.isError ? (
            <p role="alert" className="text-small text-destructive">
              {errorMessage(discard.error, "Couldn't discard the draft.")}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={discard.isPending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={discard.isPending}
              onClick={(event) => {
                event.preventDefault();
                discard.mutate(undefined, {
                  onSuccess: () => {
                    setOpen(false);
                    void navigate({
                      to: "/w/$workspace/studio/skills/drafts",
                      params: { workspace: workspaceSlug },
                    });
                  },
                });
              }}
            >
              <ButtonLabel labels={["Discard", "Discarding…"]}>
                {discard.isPending ? "Discarding…" : "Discard"}
              </ButtonLabel>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * While the author run works: what it is doing and on which Mac, over placeholders the size of
 * the review grid, so the page does not jump when the files arrive.
 */
function DraftingPanel({ run }: { run: StudioRun | null }) {
  const progress = run?.progress;
  return (
    <>
      <div
        role="status"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-card p-(--card-pad) shadow-card"
      >
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-4 animate-spin text-muted-foreground"
        />
        <p className="min-w-0 flex-1 text-sm text-text-2">
          {run === null
            ? "The author is drafting the files."
            : run.status === "queued"
              ? "Waiting for a studio Mac to draft the files."
              : `${run.skill?.name ?? "The author"} is drafting the files${
                  progress?.phase ? `: ${progress.phase}` : ""
                }.`}
        </p>
        {run?.device ? <DeviceChip device={run.device} /> : null}
        {run?.startedAt ? (
          <span className="text-muted-foreground text-xs tabular-nums">
            started <RelativeTime value={run.startedAt} />
          </span>
        ) : null}
      </div>
      <ReviewGridSkeleton />
    </>
  );
}

/** What a failed or discarded draft says above its files. */
function StatusBanner({
  draft,
  run,
  workspaceSlug,
}: {
  draft: SkillDraft;
  run: StudioRun | null;
  workspaceSlug: string;
}) {
  if (draft.status === "published" && draft.publishedSkill) {
    const { name, version } = draft.publishedSkill;
    return (
      <Banner
        action={
          <Button asChild size="sm" variant="outline">
            <Link
              to="/w/$workspace/studio/skills/$name"
              params={{ workspace: workspaceSlug, name }}
              search={version === null ? {} : { version }}
            >
              Open the skill
            </Link>
          </Button>
        }
      >
        Published as <span className="font-mono">{name}</span>
        {version === null ? "" : ` v${version}`}. {PUBLISH_GLOBAL_NOTE} This draft is read only;
        fork it to change the skill.
      </Banner>
    );
  }
  if (draft.status === "failed") {
    return (
      <Banner tone="destructive">
        {run?.error
          ? `The author run failed: ${run.error.message}`
          : "The author run ended without writing the draft."}
        {draft.files.length > 0 ? " The files below are the last saved ones." : ""}
      </Banner>
    );
  }
  if (draft.status === "discarded") {
    return (
      <Banner>Discarded. The draft is kept for the record and can no longer be edited.</Banner>
    );
  }
  return null;
}

export function Banner({
  tone = "muted",
  children,
  action,
}: {
  tone?: "muted" | "destructive";
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role={tone === "destructive" ? "alert" : "status"}
      className={cn(
        "flex flex-col gap-2.5 rounded-lg p-3 sm:flex-row sm:items-center",
        tone === "destructive" ? "bg-destructive/8 text-destructive" : "bg-muted text-text-2",
      )}
    >
      {tone === "destructive" ? (
        <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
      ) : null}
      <p className="min-w-0 flex-1 text-body">{children}</p>
      {action ? <div className="flex shrink-0 gap-1.5">{action}</div> : null}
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

/** The review grid's placeholder, with the grid's own classes so it holds the same space. */
function ReviewGridSkeleton() {
  return (
    <div aria-hidden="true" data-draft-skeleton="" className={DRAFT_GRID_CLASSES.grid}>
      <Skeleton className={cn(DRAFT_GRID_CLASSES.files, "rounded-xl")} />
      <Skeleton className={cn(DRAFT_GRID_CLASSES.picker, "h-(--control-h) rounded-md")} />
      <Skeleton className={cn(DRAFT_GRID_CLASSES.editor, "rounded-xl")} />
      <div className={DRAFT_GRID_CLASSES.side}>
        {[0, 1, 2].map((card) => (
          <Skeleton key={card} className="h-40 rounded-xl" />
        ))}
      </div>
    </div>
  );
}

/** The page's placeholder: the header and the review grid, at their loaded sizes. */
export function DraftPageSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-(--grid-gap)">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-80 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <ReviewGridSkeleton />
    </div>
  );
}
