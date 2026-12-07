import type { ResearchPostDetail } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@loomcast/ui/components/chart";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { ExternalLinkIcon, FileTextIcon, PlayIcon, ScanSearchIcon } from "lucide-react";
import { useState } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { errorMessage, isApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { PageAvatar } from "../pages/PageBits";
import {
  canExtract,
  formatCount,
  formatLength,
  formatOutlier,
  handleText,
  POST_KIND_LABELS,
  postTitle,
  RESEARCH_PLATFORM_LABELS,
} from "./format";
import { PathLink, researchPageHref, researchPostHref } from "./links";
import { ExtractPill, OutlierBadge } from "./PostBits";
import { postDetailQueryOptions, useExtractPosts } from "./queries";

// The post detail dialog of the Posts tab (`?post=<id>`): the stored thumbnail with a play button
// that opens the original, the page, the caption, every number with the outlier against the
// page's median, the views over the snapshots we hold, when it was posted and read, and the
// extraction with its Extract action. The full post page stays one link away.

const chartConfig = { views: { label: "Views", color: "var(--chart-1)" } } satisfies ChartConfig;

/** Controlled by the address: open while `videoId` is set. */
export function PostDialog({
  videoId,
  workspaceParam,
  readOnly,
  onClose,
}: {
  videoId: string | undefined;
  workspaceParam: string;
  readOnly: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={videoId !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-slot="post-dialog"
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 sm:max-w-4xl"
      >
        <ScrollArea className="min-h-0 flex-1" viewportClassName="max-h-[calc(100dvh-2rem)]">
          {videoId !== undefined ? (
            <PostDialogBody videoId={videoId} workspaceParam={workspaceParam} readOnly={readOnly} />
          ) : null}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

function PostDialogBody({
  videoId,
  workspaceParam,
  readOnly,
}: {
  videoId: string;
  workspaceParam: string;
  readOnly: boolean;
}) {
  const detail = useQuery(postDetailQueryOptions(videoId));
  if (detail.data === undefined) {
    if (detail.isError) {
      const gone = isApiError(detail.error, 404);
      return (
        <div className="p-5">
          <DialogTitle className="sr-only">Post</DialogTitle>
          <DialogDescription className="sr-only">The post could not be loaded.</DialogDescription>
          <ErrorState
            size="compact"
            title={gone ? "This post is gone" : "Couldn't load the post"}
            error={gone ? undefined : detail.error}
            onRetry={gone ? undefined : () => void detail.refetch()}
            retrying={detail.isFetching}
          />
        </div>
      );
    }
    return <PostDialogSkeleton />;
  }
  return (
    <PostDialogView detail={detail.data} workspaceParam={workspaceParam} readOnly={readOnly} />
  );
}

function PostDialogView({
  detail,
  workspaceParam,
  readOnly,
}: {
  detail: ResearchPostDetail;
  workspaceParam: string;
  readOnly: boolean;
}) {
  const { post, page } = detail;
  const title = postTitle(post);
  const numbers = [
    { label: "Views", value: post.views },
    { label: "Likes", value: post.likes },
    { label: "Comments", value: post.comments },
    { label: "Shares", value: post.shares },
    ...(post.saves !== null ? [{ label: "Saves", value: post.saves }] : []),
  ];

  return (
    <div className="grid min-w-0 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <div className="bg-muted/40 p-4 sm:p-5">
        <Thumbnail detail={detail} />
      </div>

      <div className="flex min-w-0 flex-col gap-4 p-4 pt-3 sm:p-5 sm:pr-12">
        <header className="flex min-w-0 items-center gap-3 pr-8 sm:pr-0">
          <PageAvatar page={page} />
          <div className="flex min-w-0 flex-col">
            <PathLink
              href={researchPageHref(workspaceParam, page.id)}
              className="truncate rounded-sm font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {handleText(page.handle, page.platform)}
            </PathLink>
            <span className="truncate text-muted-foreground text-small">
              {[page.displayName, RESEARCH_PLATFORM_LABELS[page.platform]]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        </header>

        <div className="flex min-w-0 flex-col gap-1.5">
          <DialogTitle className="line-clamp-2 break-words">{title}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-small">
              {post.kind ? <span>{POST_KIND_LABELS[post.kind]}</span> : null}
              {post.durationS !== null ? <span>{formatLength(post.durationS)}</span> : null}
              <span>
                Posted{" "}
                {post.postedAt ? (
                  <>
                    {post.postedAtApprox ? "about " : ""}
                    <RelativeTime value={post.postedAt} format="relative" />
                  </>
                ) : (
                  "at an unknown time"
                )}
              </span>
              <span>
                Numbers read{" "}
                {post.metricsAt ? (
                  <RelativeTime value={post.metricsAt} format="relative" />
                ) : (
                  "never"
                )}
              </span>
            </div>
          </DialogDescription>
        </div>

        {post.caption ? (
          <ScrollArea viewportClassName="max-h-28">
            <p className="whitespace-pre-line break-words pr-2 text-sm text-text-2">
              {post.caption}
            </p>
          </ScrollArea>
        ) : null}

        <section aria-label="Numbers" className="flex flex-col gap-3">
          <dl className="grid grid-cols-3 gap-x-4 gap-y-3 sm:grid-cols-5">
            {numbers.map((number) => (
              <div key={number.label} className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-muted-foreground text-small">{number.label}</dt>
                <dd className="font-semibold text-foreground tnum">{formatCount(number.value)}</dd>
              </div>
            ))}
          </dl>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <OutlierBadge post={post} />
            <span className="text-text-2">{outlierText(detail)}</span>
          </p>
        </section>

        <ViewsChart detail={detail} />

        <section
          aria-label="Extraction"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-muted/50 px-3 py-2.5"
        >
          <ExtractPill post={post} />
          {post.extractError ? (
            <span className="min-w-0 truncate text-muted-foreground text-small">
              {post.extractError.message}
            </span>
          ) : null}
          {readOnly ? null : <ExtractAction detail={detail} />}
        </section>

        <footer className="flex flex-wrap gap-2">
          {post.url ? (
            <Button variant="outline" size="sm" asChild>
              <a href={post.url} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon aria-hidden="true" />
                Open original
              </a>
            </Button>
          ) : null}
          <Button variant="outline" size="sm" asChild>
            <PathLink href={researchPageHref(workspaceParam, page.id)}>Open page</PathLink>
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <PathLink href={researchPostHref(workspaceParam, post.id)}>
              <FileTextIcon aria-hidden="true" />
              Full post page
            </PathLink>
          </Button>
        </footer>
      </div>
    </div>
  );
}

/** "12.4× the page's median of 21K views", or why there is no outlier yet. */
export function outlierText(detail: Pick<ResearchPostDetail, "post" | "page">): string {
  const { post, page } = detail;
  if (post.outlierScore === null) {
    return page.medianViews === null
      ? "No outlier yet: the page has no median views."
      : `The page's median is ${formatCount(page.medianViews)} views.`;
  }
  const median = page.medianViews === null ? "" : ` of ${formatCount(page.medianViews)} views`;
  return `${formatOutlier(post.outlierScore)} the page's median${median}`;
}

/** The stored thumbnail, large, with a play button that opens the original in a new tab. */
function Thumbnail({ detail }: { detail: ResearchPostDetail }) {
  const { post } = detail;
  const [failed, setFailed] = useState(false);
  const src = post.thumbnailUrl ?? post.coverUrl;
  const image =
    src && !failed ? (
      <img
        src={src}
        alt=""
        decoding="async"
        onError={() => setFailed(true)}
        className="absolute inset-0 size-full object-cover"
      />
    ) : (
      <span className="absolute inset-0 flex items-center justify-center p-4 text-center text-muted-foreground text-small">
        {post.thumbnailStatus === "pending" ? "The thumbnail is on its way." : "No thumbnail."}
      </span>
    );
  const box =
    "relative mx-auto flex aspect-[9/16] w-full max-w-56 overflow-hidden rounded-lg bg-muted sm:max-w-none";
  if (!post.url) return <div className={box}>{image}</div>;
  return (
    <a
      href={post.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Play on ${RESEARCH_PLATFORM_LABELS[post.platform]} (opens a new tab)`}
      className={cn(
        box,
        "group outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
      )}
    >
      {image}
      <span
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/20"
      >
        <span className="flex size-12 items-center justify-center rounded-full bg-black/60 text-white shadow-pop transition-transform group-hover:scale-105">
          <PlayIcon className="ml-0.5 size-5 fill-current" />
        </span>
      </span>
    </a>
  );
}

/** Views at each snapshot we hold, as an area over time. */
function ViewsChart({ detail }: { detail: ResearchPostDetail }) {
  const rows = detail.snapshots
    .filter((snapshot) => snapshot.views !== null)
    .map((snapshot) => ({
      at: Date.parse(snapshot.capturedAt),
      label: formatDateTime(snapshot.capturedAt),
      views: snapshot.views as number,
    }));
  const first = rows[0];
  const last = rows.at(-1);
  if (rows.length < 2 || first === undefined || last === undefined) {
    return (
      <p className="rounded-lg border border-divider border-dashed px-3 py-4 text-center text-muted-foreground text-small">
        {rows.length === 1
          ? "One reading of the views so far. The line starts with the next refresh."
          : "No views read yet."}
      </p>
    );
  }
  const day = (value: number) =>
    new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <section aria-label="Views over time" className="flex flex-col gap-1">
      <ChartContainer
        config={chartConfig}
        role="img"
        aria-label={`Views over ${rows.length} readings, from ${formatCount(first.views)} to ${formatCount(last.views)}.`}
        className="aspect-auto h-36 w-full"
      >
        <AreaChart data={rows} margin={{ left: 0, right: 4, top: 6, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="2 4" />
          <XAxis
            dataKey="at"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={40}
            tickFormatter={day}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={40}
            tickCount={4}
            tickFormatter={(value: number) => formatCount(value)}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => payload[0]?.payload?.label ?? ""}
                formatter={(value) => (
                  <span className="font-medium text-foreground tnum">
                    {formatCount(Number(value))} views
                  </span>
                )}
              />
            }
          />
          <Area
            dataKey="views"
            type="monotone"
            stroke="var(--color-views)"
            fill="var(--color-views)"
            fillOpacity={0.15}
            strokeWidth={1.5}
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
      <p className="text-muted-foreground text-small">
        {formatCount(first.views)} to {formatCount(last.views)} views over {rows.length} readings
      </p>
    </section>
  );
}

function ExtractAction({ detail }: { detail: ResearchPostDetail }) {
  const extract = useExtractPosts();
  const { post } = detail;
  if (!canExtract(post) || post.extractStatus === "queued" || post.extractStatus === "running") {
    return null;
  }
  const again = post.extractStatus === "done" || post.extractStatus === "failed";
  const label = again ? "Extract again" : "Extract";
  return (
    <Button
      size="sm"
      variant={again ? "outline" : "default"}
      className="ml-auto"
      disabled={extract.isPending}
      onClick={() =>
        extract.mutate(
          { videoIds: [post.id], ...(post.extractStatus === "done" ? { force: true } : {}) },
          {
            onSuccess: () => toast.success("Extraction queued"),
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

function PostDialogSkeleton() {
  return (
    <div aria-hidden="true" className="grid sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <DialogTitle className="sr-only">Loading the post</DialogTitle>
      <DialogDescription className="sr-only">Loading.</DialogDescription>
      <div className="p-4 sm:p-5">
        <Skeleton className="mx-auto aspect-[9/16] w-full max-w-56 rounded-lg sm:max-w-none" />
      </div>
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="h-9 w-40" />
        </div>
        <Skeleton className="h-6 w-3/4" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-36 w-full" />
      </div>
    </div>
  );
}
