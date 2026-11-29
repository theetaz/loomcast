import {
  type ContentItemDetail,
  type ContentVersion,
  isComposed,
  type PipelineState,
  type VersionArtifacts,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@loomcast/ui/components/tabs";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";
import { FileQuestionIcon, HistoryIcon } from "lucide-react";
import { useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { Page } from "@/components/PageHeader";
import { ScheduleDialog } from "@/features/composer/ScheduleDialog";
import { useContentLive } from "@/features/library/use-content-live";
import { useCurrentWorkspace } from "@/features/workspace/current";
import { isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import { itemCards } from "./cards/registry";
import { useItemDecisions } from "./decisions";
import { editBlockedReason } from "./EditNotices";
import { ItemChat } from "./ItemChat";
import { ItemHeader } from "./ItemHeader";
import { JobBanner, LastErrorBanner } from "./JobBanner";
import { PostTab } from "./PostTab";
import {
  contentItemQueryOptions,
  reviewsQueryOptions,
  useFormatTarget,
  versionQueryOptions,
} from "./queries";
import { ReviewPanel } from "./ReviewPanel";
import { ScriptSkeleton, ScriptTab } from "./ScriptTab";
import { StoryboardTab } from "./StoryboardTab";
import type { ItemSearch, ItemTab } from "./search";
import type { ItemTabProps } from "./tab-props";
import { useItemJob } from "./use-item-job";
import { VersionTimeline } from "./VersionTimeline";
import { VideoTab } from "./VideoTab";
import { VoiceTab } from "./VoiceTab";

const TAB_LABELS: Record<ItemTab, string> = {
  script: "Script",
  storyboard: "Storyboard",
  voice: "Voice",
  video: "Video",
  post: "Post",
};

/** A studio video's tabs; a composed post has one, `post`. */
const PRODUCED_TABS: readonly ItemTab[] = ["script", "storyboard", "voice", "video"];
const COMPOSED_TABS: readonly ItemTab[] = ["post"];

/** The tabs a version has: the production steps of a studio video, or the composed post. */
export function tabsFor(version: VersionArtifacts): readonly ItemTab[] {
  return isComposed(version) ? COMPOSED_TABS : PRODUCED_TABS;
}

/**
 * The tab that shows the furthest a version got: the post for a composed one, the video once
 * rendered, else its last artifact.
 */
export function defaultTab(
  version: Pick<ContentVersion, "renderAssetId" | "voiceAssetId" | "hasStoryboard"> &
    VersionArtifacts,
): ItemTab {
  if (isComposed(version)) return "post";
  if (version.renderAssetId) return "video";
  if (version.voiceAssetId) return "voice";
  if (version.hasStoryboard) return "storyboard";
  return "script";
}

const EDITABLE_STATES = new Set<PipelineState>([
  "idea",
  "script",
  "storyboard",
  "voice",
  "render",
  "review",
  "approved",
]);

export interface ItemPageProps {
  itemId: string;
  search: ItemSearch;
  onSearchChange: (update: (previous: ItemSearch) => ItemSearch) => void;
}

/**
 * One video or post: header with its actions, the active job, tabs for script, storyboard, voice
 * and video (or the composed post), and a rail with the review, the version timeline and the
 * producer chat.
 */
export function ItemPage({ itemId, search, onSearchChange }: ItemPageProps) {
  useContentLive();
  const workspace = useCurrentWorkspace();
  const query = useQuery(contentItemQueryOptions(itemId));
  useTitle(query.data?.item.title ?? "Video");

  if (query.isPending) return <ItemPageSkeleton />;
  // An item lives in one workspace: a link through another one opens it there.
  if (query.data && query.data.item.workspaceId !== workspace.id) {
    return (
      <Navigate
        to="/w/$workspace/content/$itemId"
        params={{ workspace: query.data.item.workspaceId, itemId }}
        search={search}
        replace
      />
    );
  }
  if (query.isError) {
    return (
      <Page className="flex-1 justify-center">
        {isApiError(query.error, 404) ? (
          <EmptyState
            icon={FileQuestionIcon}
            title="Video not found"
            description="It may have been removed, or the link points somewhere else."
            action={
              <Button asChild variant="outline">
                <Link to="/w/$workspace/library" params={{ workspace: workspace.slug }}>
                  Open the library
                </Link>
              </Button>
            }
          />
        ) : (
          <ErrorState
            title="Couldn't load this video"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        )}
      </Page>
    );
  }
  return <ItemView detail={query.data} search={search} onSearchChange={onSearchChange} />;
}

function ItemView({
  detail,
  search,
  onSearchChange,
}: Omit<ItemPageProps, "itemId"> & { detail: ContentItemDetail }) {
  const { item, currentVersion } = detail;
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const [scheduling, setScheduling] = useState(false);
  const { job, activity } = useItemJob(detail);
  const decisions = useItemDecisions(detail, job !== null);
  const reviews = useQuery(reviewsQueryOptions(item.id));
  const format = useFormatTarget(item.seriesId, currentVersion.formatVersionId);

  const otherId =
    search.version && search.version !== currentVersion.id ? search.version : undefined;
  const other = useQuery({
    ...versionQueryOptions(item.id, otherId ?? ""),
    enabled: otherId !== undefined,
  });
  const version: ContentVersion | undefined = otherId ? other.data : currentVersion;
  const viewingCurrent = otherId === undefined;
  const shown = version ?? currentVersion;
  const tabs = tabsFor(shown);
  // A tab left in the address from another kind of version falls back to this one's default.
  const tab = search.tab && tabs.includes(search.tab) ? search.tab : defaultTab(shown);

  const canEditState = decisions.can("edit") && EDITABLE_STATES.has(item.state);
  const editBlocked = editBlockedReason({
    canEdit: canEditState,
    viewingCurrent,
    hasActiveJob: job !== null,
  });

  const viewVersion = (id: string) =>
    onSearchChange((previous) => ({
      ...previous,
      version: id === currentVersion.id ? undefined : id,
      compare: undefined,
    }));

  const requestChanges = () => {
    const field = commentRef.current;
    if (!field) return;
    field.scrollIntoView({ block: "center" });
    field.focus();
  };

  const mainCards = itemCards("main");
  const railCards = itemCards("rail");

  return (
    <Page className="max-w-(--content-max)">
      <ItemHeader
        item={item}
        series={format.series}
        decisions={decisions}
        onRequestChanges={requestChanges}
        onSchedule={() => setScheduling(true)}
      />
      {job ? (
        <JobBanner job={job} activity={activity} />
      ) : item.lastError ? (
        <LastErrorBanner error={item.lastError} />
      ) : null}

      <div className="grid items-start gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_var(--rail-w)]">
        <div className="flex min-w-0 flex-col gap-(--grid-gap)">
          {!viewingCurrent ? (
            <div
              role="status"
              className="flex flex-wrap items-center gap-2 rounded-xl bg-card px-(--card-pad) py-3 text-body shadow-card"
            >
              <HistoryIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                {version
                  ? `Showing v${version.versionNo}, an earlier version.`
                  : "Loading the version…"}{" "}
                <span className="text-muted-foreground">Edits start from the current one.</span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => viewVersion(currentVersion.id)}
              >
                Show current (v{currentVersion.versionNo})
              </Button>
            </div>
          ) : null}
          <Tabs
            value={tab}
            onValueChange={(value) =>
              onSearchChange((previous) => ({ ...previous, tab: value as ItemTab }))
            }
            className="gap-0 rounded-xl bg-card shadow-card"
          >
            <div className="flex items-center border-b px-(--card-pad) pt-2">
              <TabsList
                variant="line"
                aria-label={isComposed(shown) ? "The post" : "Parts of the video"}
              >
                {tabs.map((key) => (
                  <TabsTrigger key={key} value={key}>
                    {TAB_LABELS[key]}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            {version ? (
              <ItemTabs
                tab={tab}
                props={{
                  detail,
                  version,
                  viewingCurrent,
                  canEdit: editBlocked === null,
                  editBlocked,
                  decisions,
                  rules: format.rules,
                }}
                compareId={search.compare}
                onCompare={(id) =>
                  onSearchChange((previous) => ({ ...previous, tab: "script", compare: id }))
                }
              />
            ) : other.isError ? (
              <ErrorState
                size="compact"
                title="Couldn't load that version"
                error={other.error}
                onRetry={() => void other.refetch()}
                retrying={other.isFetching}
              />
            ) : (
              <ScriptSkeleton />
            )}
          </Tabs>
          {mainCards.map(({ id, component: Card }) => (
            <Card key={id} detail={detail} />
          ))}
        </div>

        <aside
          aria-label="Review, versions and chat"
          className="flex min-w-0 flex-col gap-(--grid-gap)"
        >
          <ReviewPanel
            item={item}
            versionNo={currentVersion.versionNo}
            decisions={decisions}
            reviews={reviews.data ?? []}
            commentRef={commentRef}
          />
          {railCards.map(({ id, component: Card }) => (
            <Card key={id} detail={detail} />
          ))}
          <VersionTimeline
            versions={detail.versions}
            currentVersionId={currentVersion.id}
            viewedVersionId={version?.id ?? otherId ?? currentVersion.id}
            reviews={reviews.data ?? []}
            onView={viewVersion}
            onCompare={(id) =>
              onSearchChange((previous) => ({ ...previous, tab: "script", compare: id }))
            }
          />
          <ItemChat item={item} />
        </aside>
      </div>
      {decisions.dialogs}
      <ScheduleDialog
        open={scheduling}
        item={item}
        version={currentVersion}
        onClose={() => setScheduling(false)}
      />
    </Page>
  );
}

function ItemTabs({
  tab,
  props,
  compareId,
  onCompare,
}: {
  tab: ItemTab;
  props: ItemTabProps;
  compareId: string | undefined;
  onCompare: (id?: string) => void;
}) {
  return (
    <>
      <TabsContent value="script">
        {tab === "script" ? (
          <ScriptTab {...props} compareId={compareId} onCompare={onCompare} />
        ) : null}
      </TabsContent>
      <TabsContent value="storyboard">
        {tab === "storyboard" ? <StoryboardTab {...props} /> : null}
      </TabsContent>
      <TabsContent value="voice">{tab === "voice" ? <VoiceTab {...props} /> : null}</TabsContent>
      <TabsContent value="video">{tab === "video" ? <VideoTab {...props} /> : null}</TabsContent>
      <TabsContent value="post">{tab === "post" ? <PostTab {...props} /> : null}</TabsContent>
    </>
  );
}

function ItemPageSkeleton() {
  return (
    <Page className="max-w-(--content-max)">
      <div aria-hidden="true" className="flex flex-col gap-2">
        <Skeleton className="h-6 w-80 max-w-full" />
        <Skeleton className="h-4 w-56" />
      </div>
      <div className="grid gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_var(--rail-w)]">
        <Skeleton aria-hidden="true" className="h-96 rounded-xl" />
        <Skeleton aria-hidden="true" className="h-64 rounded-xl" />
      </div>
    </Page>
  );
}
