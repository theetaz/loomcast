import type { ResearchPostDetail, Workspace } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Progress } from "@loomcast/ui/components/progress";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  BookmarkPlusIcon,
  CircleAlertIcon,
  ExternalLinkIcon,
  FileXIcon,
  LoaderIcon,
  ScanSearchIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { DeviceChip } from "@/features/devices/DeviceChip";
import { useDevicesCapacityLive } from "@/features/devices/queries";
import { errorMessage, isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import { outcomeSummary, queuedNothing } from "../posts/extract";
import {
  canExtract,
  formatLength,
  handleText,
  POST_KIND_LABELS,
  postTitle,
  RESEARCH_PLATFORM_LABELS,
} from "../posts/format";
import { PathLink, researchPageHref, researchPostsHref } from "../posts/links";
import { OutlierBadge } from "../posts/PostBits";
import { postDetailQueryOptions, useExtractPosts, useSaveToKnowledge } from "../posts/queries";
import { usePostsLive } from "../posts/use-posts-live";
import { BeatsCard, HookCard } from "./Breakdown";
import { KeyframesCard } from "./Keyframes";
import { MadeOfCard, SignatureCard } from "./MadeOf";
import { NumbersCard } from "./Numbers";
import { StartProjectButton } from "./StartProjectDialog";
import { failureOf, intelWarningText, taskWaitText, unavailableText } from "./words";

const postedDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

export interface PostPageProps {
  workspace: Workspace;
  /** The workspace's address segment, for links. */
  workspaceParam: string;
  /** Null when the address holds no valid id: the page says the post is not found. */
  videoId: string | null;
}

/** A research post's page: loading, not found and error states, then what we know. */
export function PostPage({ workspace, workspaceParam, videoId }: PostPageProps) {
  usePostsLive();
  useDevicesCapacityLive();
  const query = useQuery({ ...postDetailQueryOptions(videoId ?? ""), enabled: videoId !== null });
  useTitle(query.data ? `${postTitle(query.data.post)} · ${workspace.name}` : workspace.name);

  if (videoId === null || isApiError(query.error, 404)) {
    return <PostNotFound workspaceParam={workspaceParam} />;
  }
  if (query.isError && !query.data) {
    return (
      <PageState>
        <ErrorState
          title="Couldn't load this post"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </PageState>
    );
  }
  if (!query.data) return <PostPageSkeleton />;
  return (
    <PostView
      detail={query.data}
      workspaceParam={workspaceParam}
      readOnly={workspace.status !== "active"}
    />
  );
}

function PostView({
  detail,
  workspaceParam,
  readOnly,
}: {
  detail: ResearchPostDetail;
  workspaceParam: string;
  readOnly: boolean;
}) {
  const { post, intel } = detail;
  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <PostHeader detail={detail} workspaceParam={workspaceParam} readOnly={readOnly} />
      <PostStatus detail={detail} workspaceParam={workspaceParam} readOnly={readOnly} />
      {intel ? (
        <div
          data-slot="post-grid"
          className="grid items-stretch gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_24rem]"
        >
          <div
            data-slot="post-main"
            className="flex min-w-0 flex-col gap-(--grid-gap) *:last:flex-1"
          >
            <KeyframesCard
              sprite={detail.sprite}
              frames={detail.frames}
              shots={detail.shots}
              note={
                detail.sprite
                  ? `one sprite · ${detail.frames.length} cells · ${detail.sprite.cellW} px`
                  : undefined
              }
            />
            <HookCard intel={intel} />
            <BeatsCard intel={intel} shots={detail.shots} />
          </div>
          <div
            data-slot="post-side"
            className="flex min-w-0 flex-col gap-(--grid-gap) *:last:flex-1"
          >
            <NumbersCard detail={detail} />
            <MadeOfCard intel={intel} />
            <SignatureCard intel={intel} />
          </div>
        </div>
      ) : (
        <div
          data-slot="post-grid"
          className="grid items-stretch gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_24rem]"
        >
          <div
            data-slot="post-main"
            className="flex min-w-0 flex-col gap-(--grid-gap) *:last:flex-1"
          >
            <ListedOnly detail={detail} readOnly={readOnly} />
            {post.caption ? <CaptionCard caption={post.caption} /> : null}
          </div>
          <div
            data-slot="post-side"
            className="flex min-w-0 flex-col gap-(--grid-gap) *:last:flex-1"
          >
            <NumbersCard detail={detail} />
          </div>
        </div>
      )}
    </div>
  );
}

/** The caption as the platform shows it: third-party text, plain. */
function CaptionCard({ caption }: { caption: string }) {
  return (
    <SectionCard title="Caption" note="as posted">
      <p className="whitespace-pre-line break-words text-sm">{caption}</p>
    </SectionCard>
  );
}

/** Before any extraction: what a breakdown would add, and the button that asks for one. */
function ListedOnly({ detail, readOnly }: { detail: ResearchPostDetail; readOnly: boolean }) {
  const { post } = detail;
  const video = post.kind !== "image" && post.kind !== "text";
  return (
    <SectionCard title="How it was made">
      <EmptyState
        size="compact"
        icon={ScanSearchIcon}
        title={video ? "Extract to see how it was made" : "Not a video"}
        description={
          video
            ? "An extraction keeps the hook, beats, shots, sound and style of the post, and a few small frames. The video itself is deleted on the studio Mac."
            : "Images and text posts keep their numbers and caption; there is nothing to extract."
        }
        action={
          video && !readOnly && canExtract(post) ? <ExtractButton detail={detail} primary /> : null
        }
      />
    </SectionCard>
  );
}

function PostHeader({
  detail,
  workspaceParam,
  readOnly,
}: {
  detail: ResearchPostDetail;
  workspaceParam: string;
  readOnly: boolean;
}) {
  const { post, intel, page, task } = detail;
  const meta = [
    post.kind ? POST_KIND_LABELS[post.kind] : null,
    post.durationS !== null ? formatLength(post.durationS) : null,
    intel?.aspect ?? null,
    post.postedAt
      ? `posted ${post.postedAtApprox ? "about " : ""}${postedDate.format(new Date(post.postedAt))}`
      : null,
  ].filter((part): part is string => part !== null);

  return (
    <header className="flex flex-col gap-3 lg:flex-row lg:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <PathLink
          href={researchPageHref(workspaceParam, page.id)}
          className="w-fit rounded-sm text-control text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {handleText(page.handle, page.platform)} · {RESEARCH_PLATFORM_LABELS[page.platform]}
        </PathLink>
        <h1 className="break-words text-display text-foreground">{postTitle(post)}</h1>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-sm">
          {meta.map((part) => (
            <span key={part} className="after:ml-2 after:content-['·']">
              {part}
            </span>
          ))}
          <OutlierBadge post={post} />
          <span>We keep the link, not the video.</span>
        </p>
        {intel ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip>
              Breakdown: {intel.depth}
              {intel.reviewed ? " · checked by eye" : ""}
            </Chip>
            {task?.device && task.status === "succeeded" ? (
              <DeviceChip device={task.device} />
            ) : null}
            <Chip>
              cm v{intel.cmVersion.replace(/^v/, "")} ·{" "}
              {shortDate.format(new Date(intel.extractedAt))}
            </Chip>
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {post.url ? (
          <Button variant="outline" asChild>
            <a href={post.url} target="_blank" rel="noopener noreferrer">
              <ExternalLinkIcon aria-hidden="true" />
              Open original
            </a>
          </Button>
        ) : null}
        {readOnly ? null : (
          <SaveToKnowledgeButton detail={detail} workspaceParam={workspaceParam} />
        )}
        {readOnly || !intel || !canExtract(post) ? null : <ExtractButton detail={detail} />}
        {readOnly ? null : <StartProjectButton detail={detail} workspaceParam={workspaceParam} />}
      </div>
    </header>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-5 items-center rounded-sm bg-secondary px-1.5 text-2xs text-text-2">
      {children}
    </span>
  );
}

/** Extract (or Extract again for a post with a breakdown, which forces a new one). */
function ExtractButton({
  detail,
  primary = false,
}: {
  detail: ResearchPostDetail;
  primary?: boolean;
}) {
  const extract = useExtractPosts();
  const again = detail.post.extractStatus === "done" || detail.post.extractStatus === "failed";
  const label = again ? "Extract again" : "Extract";
  return (
    <Button
      variant={primary ? "default" : "outline"}
      disabled={extract.isPending}
      onClick={() =>
        extract.mutate(
          {
            videoIds: [detail.post.id],
            ...(detail.post.extractStatus === "done" ? { force: true } : {}),
          },
          {
            onSuccess: ({ results }) => {
              const summary = outcomeSummary(results);
              if (queuedNothing(results)) toast.info(summary);
              else toast.success("Extraction queued");
            },
            onError: (error) =>
              toast.error(errorMessage(error, "Couldn't ask for the extraction.")),
          },
        )
      }
    >
      <ScanSearchIcon aria-hidden="true" />
      <ButtonLabel labels={[label, "Asking…"]}>{extract.isPending ? "Asking…" : label}</ButtonLabel>
    </Button>
  );
}

function SaveToKnowledgeButton({
  detail,
  workspaceParam,
}: {
  detail: ResearchPostDetail;
  workspaceParam: string;
}) {
  const save = useSaveToKnowledge(detail.post.id);
  const navigate = useNavigate();
  return (
    <Button
      variant="outline"
      disabled={save.isPending}
      onClick={() =>
        save.mutate(undefined, {
          onSuccess: ({ entryId, created }) => {
            const open = {
              label: "Open",
              onClick: () =>
                void navigate({
                  to: "/w/$workspace/kb/$entryId",
                  params: { workspace: workspaceParam, entryId },
                }),
            };
            if (created) toast.success("Saved to Knowledge as a reference", { action: open });
            else toast.info("Already in Knowledge", { action: open });
          },
          onError: (error) => toast.error(errorMessage(error, "Couldn't save it to Knowledge.")),
        })
      }
    >
      <BookmarkPlusIcon aria-hidden="true" />
      <ButtonLabel labels={["Save to Knowledge", "Saving…"]}>
        {save.isPending ? "Saving…" : "Save to Knowledge"}
      </ButtonLabel>
    </Button>
  );
}

/**
 * Where the extraction stands, above the breakdown: queued (and why it waits), extracting (with
 * the Mac and how far), failed (by kind, with the way on), done with warnings, unavailable.
 * Nothing for a plain listed or done post.
 */
function PostStatus({
  detail,
  workspaceParam,
  readOnly,
}: {
  detail: ResearchPostDetail;
  workspaceParam: string;
  readOnly: boolean;
}) {
  const { post, task, intel } = detail;
  const notices: ReactNode[] = [];

  const removed = unavailableText(detail);
  if (removed) {
    notices.push(
      <Notice key="unavailable" tone="muted" icon={FileXIcon} title="Unavailable">
        {removed}
      </Notice>,
    );
  }

  if (post.extractStatus === "queued") {
    notices.push(
      <Notice key="queued" tone="muted" icon={LoaderIcon} title="Extraction queued">
        {task && task.status === "queued" ? taskWaitText(task) : "Waiting for a studio Mac."}
      </Notice>,
    );
  } else if (post.extractStatus === "running") {
    const fraction = task?.progress?.fraction;
    notices.push(
      <Notice
        key="running"
        tone="muted"
        icon={LoaderIcon}
        title="Extracting"
        aside={task?.device ? <DeviceChip device={task.device} /> : null}
      >
        <span className="flex flex-col gap-2">
          <span>
            {task?.progress?.phase ? `Step: ${task.progress.phase}` : "Working on it."}
            {fraction !== undefined ? (
              <span className="tnum"> · {Math.round(fraction * 100)}%</span>
            ) : null}
          </span>
          <Progress
            aria-label="Extraction progress"
            value={fraction !== undefined ? Math.round(fraction * 100) : null}
            className="max-w-80"
          />
        </span>
      </Notice>,
    );
  }

  const failure = failureOf(detail);
  if (failure) {
    notices.push(
      <Notice
        key="failed"
        tone="danger"
        icon={CircleAlertIcon}
        title={failure.title}
        aside={
          readOnly ? null : failure.way === "paste_into_project" ? (
            <Button size="sm" variant="outline" asChild>
              <PathLink href={`/w/${encodeURIComponent(workspaceParam)}/studio/projects?new=1`}>
                Paste into a project
              </PathLink>
            </Button>
          ) : null
        }
      >
        {failure.message}
      </Notice>,
    );
  }

  for (const warning of intel?.warnings ?? []) {
    notices.push(
      <Notice key={`warning-${warning.code}`} tone="muted" icon={CircleAlertIcon} title="Note">
        {intelWarningText(warning)}
      </Notice>,
    );
  }

  if (notices.length === 0) return null;
  return (
    <section aria-label="Extraction" className="flex flex-col gap-2">
      {notices}
    </section>
  );
}

function Notice({
  tone,
  icon: Icon,
  title,
  aside,
  children,
}: {
  tone: "muted" | "danger";
  icon: typeof LoaderIcon;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      data-tone={tone}
      className={cn(
        "flex flex-wrap items-start gap-x-3 gap-y-2 rounded-xl bg-card px-(--card-pad) py-3 shadow-card",
        tone === "danger" && "ring-1 ring-destructive/30",
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "danger" ? "text-destructive" : "text-muted-foreground",
        )}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
        <p className="font-medium text-foreground">{title}</p>
        <div className="text-muted-foreground">{children}</div>
      </div>
      {aside ? <div className="flex shrink-0 items-center gap-2">{aside}</div> : null}
    </div>
  );
}

function PostNotFound({ workspaceParam }: { workspaceParam: string }) {
  return (
    <PageState>
      <h1 className="sr-only">Post not found</h1>
      <EmptyState
        icon={FileXIcon}
        title="Post not found"
        description="Its page may have been removed from Research, or the link points somewhere else."
        action={
          <Button asChild variant="outline">
            <PathLink href={researchPostsHref(workspaceParam)}>All posts</PathLink>
          </Button>
        }
      />
    </PageState>
  );
}

/** The page's placeholder: the header and the cards at their loaded sizes. */
export function PostPageSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-(--grid-gap)">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-96 max-w-full" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid items-stretch gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex flex-col gap-(--grid-gap)">
          <Skeleton className="h-52 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
        <Skeleton className="hidden min-h-96 rounded-xl lg:block" />
      </div>
    </div>
  );
}
