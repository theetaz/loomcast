import type { ResearchPageDetail, ResearchPageSchedule, Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { StatGroup, StatTile } from "@loomcast/ui/components/stat-tile";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { ExternalLinkIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { useWorkspaceTitle } from "@/features/workspace/WorkspaceLayout";
import { isApiError } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import {
  formatCount,
  formatFullCount,
  formatPerWeek,
  formatShare,
  listSourceLabel,
  pageName,
  RESEARCH_PLATFORM_BG,
  RESEARCH_PLATFORM_LABELS,
  refreshLabel,
} from "../format";
import { researchTabPath } from "../links";
import { PageStateChip, pageState } from "../pages/PageBits";
import {
  researchHistoryQueryOptions,
  researchPageQueryOptions,
  researchScheduleQueryOptions,
} from "../queries";
import { OverBudgetBanner } from "../settings/Budgets";
import { HrefLink } from "../shell/HrefLink";
import { useResearchLive } from "../use-research-live";
import { FollowersCard } from "./FollowersCard";
import { breakoutCountText, typicalGapText } from "./numbers";
import { RelevancePopover } from "./RelevancePopover";
import { ScanProgress } from "./ScanControls";
import { ScheduleCard } from "./ScheduleCard";

/** The profile's two-column blocks: they stack under `lg` and end level from it. */
export const PROFILE_PAIR = "grid items-stretch gap-(--grid-gap) lg:grid-cols-2";

const EXTRACT_LABELS = { breakouts: "breakouts", all_new: "every new post", manual: "by hand" };

/** "+14K in 30 days", or null before two snapshots 30 days apart. */
export function followersChangeText(change: number | null): string | null {
  if (change === null) return null;
  return `${change >= 0 ? "+" : "−"}${formatCount(Math.abs(change))} in 30 days`;
}

/**
 * A research page's profile (spec 5d): who it is, its relevance with its parts, where its data
 * comes from; then its numbers, followers over time beside when it posts. `children` is what
 * follows below (breakouts, formats, posts, the report).
 */
export function PageProfile({
  workspace,
  pageId,
  actions,
  children,
}: {
  workspace: Pick<Workspace, "id" | "slug" | "name">;
  pageId: string;
  /** The header's actions beside "Open on …", such as Refresh and Scan now. */
  actions?: (detail: ResearchPageDetail) => ReactNode;
  children?: (detail: ResearchPageDetail) => ReactNode;
}) {
  useResearchLive(workspace.id);
  const detail = useQuery(researchPageQueryOptions(pageId));
  const history = useQuery(researchHistoryQueryOptions(pageId));
  const schedule = useQuery(researchScheduleQueryOptions(pageId));

  if (detail.data === undefined) {
    if (detail.isError) {
      return isApiError(detail.error, 404) ? (
        <ErrorState
          title="This page isn't in Research"
          error={detail.error}
          action={
            <Button variant="outline" asChild>
              <HrefLink href={researchTabPath(workspace.slug, "pages")}>All pages</HrefLink>
            </Button>
          }
        />
      ) : (
        <ErrorState
          title="Couldn't load the page"
          error={detail.error}
          onRetry={() => void detail.refetch()}
          retrying={detail.isFetching}
        />
      );
    }
    return <ProfileSkeleton />;
  }

  const data = detail.data;
  return (
    <>
      <ProfileHeader detail={data} actions={actions?.(data)} />
      {data.page.activeScan ? <ScanProgress page={data.page} scan={data.page.activeScan} /> : null}
      <SourceBanner detail={data} />
      <OverBudgetBanner workspaceId={workspace.id} />
      <StatTiles detail={data} schedule={schedule.data} />
      <div className={PROFILE_PAIR} data-slot="profile-history">
        <FollowersCard history={history.data} />
        <ScheduleCard page={data.page} schedule={schedule.data} workspaceSlug={workspace.slug} />
      </div>
      {children?.(data)}
    </>
  );
}

function ProfileHeader({ detail, actions }: { detail: ResearchPageDetail; actions: ReactNode }) {
  const { page } = detail;
  useWorkspaceTitle(pageName(page));
  const now = useNow();
  const state = pageState(page);
  const source = listSourceLabel(page);
  const platform = RESEARCH_PLATFORM_LABELS[page.platform];
  return (
    <PageHeader
      title={
        <span className="inline-flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className={cn("size-2.5 shrink-0 rounded-full", RESEARCH_PLATFORM_BG[page.platform])}
          />
          <span className="min-w-0 break-words">{pageName(page)}</span>
        </span>
      }
      description={
        <div className="flex flex-col gap-2">
          <p className="text-pretty">
            {[page.displayName, platform].filter(Boolean).join(" · ")}
            {page.bio ? (
              <span className="mt-0.5 line-clamp-2 block text-sm" title={page.bio}>
                {page.bio}
              </span>
            ) : null}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <RelevancePopover page={page} />
            <Chip>
              {page.lastListedAt
                ? `${source ?? "Listed"} · listed ${formatRelative(page.lastListedAt, now)}`
                : "Not listed yet"}
            </Chip>
            <Chip>Refresh: {refreshLabel(page).toLowerCase()}</Chip>
            <Chip>Extract: {EXTRACT_LABELS[page.extractPolicy]}</Chip>
            {/* Limits and a first listing are said beside this already. */}
            {state && state.key !== "limited" && state.key !== "unlisted" ? (
              <PageStateChip state={state} />
            ) : null}
          </div>
        </div>
      }
      actions={
        <>
          <Button variant="outline" asChild>
            <a href={page.profileUrl} target="_blank" rel="noreferrer noopener">
              <ExternalLinkIcon aria-hidden="true" />
              Open on {platform}
            </a>
          </Button>
          {actions}
        </>
      }
    />
  );
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-6 items-center rounded-sm bg-secondary px-2 text-text-2 text-xs tabular-nums">
      {children}
    </span>
  );
}

/** What the source could not give, why the last listing failed, or that the page is archived. */
function SourceBanner({ detail }: { detail: ResearchPageDetail }) {
  const { page } = detail;
  const notes: { key: string; tone: "info" | "warning"; text: string }[] = [];
  if (page.status === "archived") {
    notes.push({
      key: "archived",
      tone: "info",
      text: "Archived: its data is kept and it is never refreshed.",
    });
  }
  if (page.listError) {
    notes.push({
      key: "error",
      tone: "warning",
      text: `The last listing failed: ${page.listError.message}`,
    });
  }
  if (page.platform === "facebook" && page.status !== "archived") {
    notes.push({
      key: "manual",
      tone: "info",
      text: "Facebook doesn't let Loomcast list a page's posts. Scan now with links to the posts you want.",
    });
  }
  if (page.listLimits.length > 0) {
    notes.push({
      key: "limited",
      tone: "info",
      text: `Limited source: ${page.listLimits.join(" · ")}.`,
    });
  }
  if (notes.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {notes.map((note) => (
        <p
          key={note.key}
          role="note"
          data-banner={note.key}
          className={cn(
            "flex items-start gap-2 rounded-lg px-3 py-2 text-sm",
            note.tone === "warning" ? "bg-warning/10 text-foreground" : "bg-muted text-text-2",
          )}
        >
          {note.tone === "warning" ? (
            <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          ) : (
            <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          )}
          {note.text}
        </p>
      ))}
    </div>
  );
}

/** Followers, posts a week, median views and breakout rate, four tiles of equal height. */
function StatTiles({
  detail,
  schedule,
}: {
  detail: ResearchPageDetail;
  schedule: ResearchPageSchedule | undefined;
}) {
  const { page } = detail;
  const sub = (text: string | null) => (
    <span className="block min-h-[1lh] text-muted-foreground text-sm">{text ?? ""}</span>
  );
  return (
    <StatGroup aria-label="Numbers" data-slot="profile-stats">
      <StatTile
        label="Followers"
        value={
          <span title={formatFullCount(page.followers)}>{formatFullCount(page.followers)}</span>
        }
        chart={sub(followersChangeText(detail.followersChange30d))}
      />
      <StatTile
        label="Posts a week"
        value={formatPerWeek(page.postsPerWeek)}
        chart={sub(typicalGapText(schedule?.typicalGapHours ?? null))}
      />
      <StatTile
        label="Median views"
        value={formatCount(page.medianViews)}
        chart={sub(page.medianViews === null ? null : "last 30 posts")}
      />
      <StatTile
        label="Breakout rate"
        value={formatShare(page.breakoutRate)}
        chart={sub(breakoutCountText(page.breakoutRate))}
      />
    </StatGroup>
  );
}

/** The profile at its real sizes while it loads. */
function ProfileSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-(--grid-gap)">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-5 w-96 max-w-full" />
        <Skeleton className="h-6 w-80 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-28 rounded-none" />
        ))}
      </div>
      <div className={PROFILE_PAIR}>
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
      </div>
    </div>
  );
}
