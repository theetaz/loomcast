import {
  type ContentItemDetail,
  type ContentVersion,
  isComposed,
  type PipelineState,
  type VersionArtifacts,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@loomcast/ui/components/tabs";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useRouter } from "@tanstack/react-router";
import { FileQuestionIcon, HistoryIcon } from "lucide-react";
import {
  type CSSProperties,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DEFAULT_ORIGIN, parseOrigin } from "@/app/nav/origin";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { StageFor } from "@/features/asset-archive/StageFor";
import { ScheduleDialog } from "@/features/composer/ScheduleDialog";
import { useContentLive } from "@/features/library/use-content-live";
import { scenesOf } from "@/features/player/scenes";
import { useCurrentWorkspace } from "@/features/workspace/current";
import { isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import { itemCards } from "./cards/registry";
import { DetailsTab } from "./DetailsTab";
import { useItemDecisions } from "./decisions";
import { editBlockedReason } from "./EditNotices";
import { ItemChat } from "./ItemChat";
import { ItemActionBar, ItemHeader } from "./ItemHeader";
import { useItemLinkOptions } from "./ItemLink";
import {
  ChangesRequestedBanner,
  changesRequestedReview,
  JobBanner,
  LastErrorBanner,
} from "./JobBanner";
import { OriginNav, useQueuePlace } from "./OriginNav";
import { PostTab } from "./PostTab";
import { ItemPlayerProvider, useItemPlayerState } from "./player-context";
import {
  contentItemQueryOptions,
  reviewsQueryOptions,
  useFormatTarget,
  versionQueryOptions,
} from "./queries";
import { ScriptSkeleton, ScriptTab } from "./ScriptTab";
import { StoryboardTab } from "./StoryboardTab";
import type { ItemSearch, ItemTab } from "./search";
import type { ItemTabProps } from "./tab-props";
import { useItemJob } from "./use-item-job";
import { VersionPicker } from "./VersionPicker";
import { VoiceTab } from "./VoiceTab";

const TAB_LABELS: Record<ItemTab, string> = {
  script: "Script",
  storyboard: "Storyboard",
  voice: "Voice",
  details: "Details",
  chat: "Chat",
  post: "Post",
};

/** A studio video's tabs; a composed post has one, `post`. */
const PRODUCED_TABS: readonly ItemTab[] = ["script", "storyboard", "voice", "details"];
const COMPOSED_TABS: readonly ItemTab[] = ["post"];

/**
 * The tabs a version has: the production steps of a studio video, or the composed post; plus
 * Chat when the page is too narrow for the chat column.
 */
export function tabsFor(
  version: VersionArtifacts,
  { chatColumn = true }: { chatColumn?: boolean } = {},
): readonly ItemTab[] {
  const tabs = isComposed(version) ? COMPOSED_TABS : PRODUCED_TABS;
  return chatColumn ? tabs : [...tabs, "chat"];
}

/**
 * The tab a version opens on: the post for a composed one, else its storyboard, else its voice,
 * else the script. The video itself is always on the stage.
 */
export function defaultTab(
  version: Pick<ContentVersion, "voiceAssetId" | "hasStoryboard"> & VersionArtifacts,
): ItemTab {
  if (isComposed(version)) return "post";
  if (version.hasStoryboard) return "storyboard";
  if (version.voiceAssetId) return "voice";
  return "script";
}

/** Column widths at which the page body gains a column (section 5a of the review spec). */
const TWO_COLUMNS_PX = 860;
const THREE_COLUMNS_PX = 1240;
const CHAT_BESIDE_TABS_PX = 1000;

/** The body's columns: stage, tabs and chat; or without a stage, tabs and chat. */
export function bodyColumns(
  width: number,
  hasStage: boolean,
): { columns: number; chatColumn: boolean } {
  if (!hasStage) {
    const chatColumn = width >= CHAT_BESIDE_TABS_PX;
    return { columns: chatColumn ? 2 : 1, chatColumn };
  }
  if (width >= THREE_COLUMNS_PX) return { columns: 3, chatColumn: true };
  return { columns: width >= TWO_COLUMNS_PX ? 2 : 1, chatColumn: false };
}

/** The element's width, measured before paint so the first frame has the right columns. */
function useBodyWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(element.getBoundingClientRect().width || window.innerWidth);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/**
 * The sticky columns' height: the viewport under the top bar, at least 26rem. It has no upper
 * limit on purpose: a card shorter than the viewport would stop above the grid's end when the
 * page is scrolled to the bottom, leaving a gap beside the tabs.
 */
const BODY_STYLE: CSSProperties & Record<"--stage-h", string> = {
  "--stage-h": "max(26rem, calc(100svh - var(--topbar-h) - 2 * var(--grid-gap)))",
};

const STICKY_COLUMN = "sticky top-[calc(var(--topbar-h)+var(--grid-gap))] h-(--stage-h)";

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
 * One video or post: the header with its actions and the active job, then the body: the player
 * on a sticky stage, the tabs (script, storyboard, voice and details, or the composed post) with
 * the version picker, and the producer chat as a column on wide screens or a tab on narrow ones.
 * Columns end level at every height.
 */
export function ItemPage({ itemId, search, onSearchChange }: ItemPageProps) {
  useContentLive();
  const workspace = useCurrentWorkspace();
  const query = useQuery(contentItemQueryOptions(itemId));
  // Read with the item, not after it: a video sent back for changes shows a banner above the body,
  // so the reviews decide the page's layout. Until both answer, the skeleton holds the page.
  const reviews = useQuery(reviewsQueryOptions(itemId));
  useTitle(query.data?.item.title ?? "Video");

  const sentBackUnknown = query.data?.item.state === "script" && reviews.isPending;
  if (query.isPending || sentBackUnknown) return <ItemPageSkeleton />;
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
      <PageState>
        {isApiError(query.error, 404) ? (
          <EmptyState
            icon={FileQuestionIcon}
            title="Video not found"
            description="It may have been removed, or the link points somewhere else."
            action={
              <Button asChild variant="outline">
                <Link to="/w/$workspace/library" params={{ workspace: workspace.slug }}>
                  Library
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
      </PageState>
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
  const workspace = useCurrentWorkspace();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [scheduling, setScheduling] = useState(false);
  const { job, activity } = useItemJob(detail);
  const reviews = useQuery(reviewsQueryOptions(item.id));
  const origin = parseOrigin(search.from) ?? DEFAULT_ORIGIN;
  const place = useQueuePlace(item, workspace.id);
  const linkOptions = useItemLinkOptions();
  const router = useRouter();
  const decisions = useItemDecisions(detail, job !== null, {
    // The place is read before the decision takes the video out of the queue.
    afterApprove: () => {
      if (!place) return null;
      const target = place.next ?? place.previous;
      if (target) {
        return {
          label: "Next video",
          onClick: () =>
            void router.navigate(linkOptions(target, origin, undefined, { keepOrigin: true })),
        };
      }
      return {
        label: "Back to Review",
        onClick: () =>
          void router.navigate({
            to: "/w/$workspace/review",
            params: { workspace: workspace.slug },
          }),
      };
    },
  });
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
  const renderAssetId = !isComposed(shown) && version ? version.renderAssetId : null;

  // The stage player and the scenes of the version on show, for the tabs' scene controls.
  const scenes = useMemo(
    () => scenesOf(shown, format.rules?.voiceSpeed ?? 1),
    [shown, format.rules?.voiceSpeed],
  );
  const { value: itemPlayer, bind: bindPlayer } = useItemPlayerState(
    scenes,
    renderAssetId !== null,
  );

  const width = useBodyWidth(bodyRef);
  const { columns, chatColumn } = bodyColumns(width, renderAssetId !== null);
  const tabs = tabsFor(shown, { chatColumn });
  // A tab left in the address from another kind of version, or Chat while the chat is a column,
  // falls back to this version's default.
  const tab = search.tab && tabs.includes(search.tab) ? search.tab : defaultTab(shown);

  const canEditState = decisions.can("edit") && EDITABLE_STATES.has(item.state);
  const editBlocked = editBlockedReason({
    canEdit: canEditState,
    viewingCurrent,
    hasActiveJob: job !== null,
  });

  const changeTab = (next: ItemTab) => onSearchChange((previous) => ({ ...previous, tab: next }));

  const viewVersion = (id: string) =>
    onSearchChange((previous) => ({
      ...previous,
      version: id === currentVersion.id ? undefined : id,
      compare: undefined,
    }));

  const compareWith = (id?: string) =>
    onSearchChange((previous) => ({ ...previous, tab: "script", compare: id }));

  // The chip in the dialog reads the stage player's time when there is one.
  const requestChanges = () =>
    decisions.openRequestChanges(
      itemPlayer.available ? () => itemPlayer.handle.currentMs() : undefined,
    );

  const mainCards = itemCards("main");
  const beside = columns > 1;
  // On a phone-width page the review actions move to a bar at the foot of the screen.
  const actionBar = item.state === "review" && width > 0 && width < TWO_COLUMNS_PX;
  const sentBack = changesRequestedReview(item, reviews.data ?? []);
  const actionContext = {
    item,
    decisions,
    renderAssetId: currentVersion.renderAssetId,
    hasVoice: currentVersion.voiceAssetId !== null,
    onRequestChanges: requestChanges,
    onSchedule: () => setScheduling(true),
  };

  return (
    <ItemPlayerProvider value={itemPlayer}>
      <ItemHeader
        {...actionContext}
        series={format.series}
        actionBar={actionBar}
        nav={<OriginNav origin={origin} workspaceSlug={workspace.slug} place={place} />}
      />
      {job ? (
        <JobBanner job={job} activity={activity} />
      ) : item.lastError ? (
        <LastErrorBanner error={item.lastError} />
      ) : sentBack ? (
        <ChangesRequestedBanner review={sentBack} />
      ) : null}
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

      <div ref={bodyRef} data-columns={columns} style={BODY_STYLE} className="@container/item">
        <div
          className={cn(
            "grid items-stretch gap-(--grid-gap)",
            renderAssetId
              ? "@min-[860px]/item:grid-cols-[clamp(16.5rem,30cqw,21.25rem)_minmax(0,1fr)] @min-[1240px]/item:grid-cols-[clamp(18rem,26cqw,23.75rem)_minmax(0,1fr)_var(--rail-w)]"
              : "@min-[1000px]/item:grid-cols-[minmax(0,1fr)_var(--rail-w)]",
          )}
        >
          {renderAssetId && version ? (
            <StageFor
              key={renderAssetId}
              item={item}
              version={version}
              renderAssetId={renderAssetId}
              columns={columns}
              playerRef={bindPlayer}
              markers={scenes}
            />
          ) : null}
          <Tabs
            value={tab}
            onValueChange={(value) => changeTab(value as ItemTab)}
            className={cn(
              "min-w-0 gap-0 rounded-xl bg-card shadow-card",
              beside && "min-h-(--stage-h)",
            )}
          >
            <div className="flex items-center gap-2 border-b px-(--card-pad) pt-2">
              <ScrollArea orientation="horizontal" className="-mb-px min-w-0 flex-1">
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
              </ScrollArea>
              <VersionPicker
                versions={detail.versions}
                currentVersionId={currentVersion.id}
                viewedVersionId={version?.id ?? otherId ?? currentVersion.id}
                reviews={reviews.data ?? []}
                onView={viewVersion}
                onCompare={compareWith}
              />
            </div>
            {version ? (
              <ItemTabs
                tab={tab}
                item={item}
                chatClassName={beside ? "min-h-96 flex-1" : "h-[clamp(24rem,70svh,40rem)]"}
                props={{
                  detail,
                  version,
                  viewingCurrent,
                  canEdit: editBlocked === null,
                  editBlocked,
                  decisions,
                  rules: format.rules,
                  sceneId: search.scene,
                }}
                compareId={search.compare}
                onCompare={compareWith}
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
          {chatColumn ? <ItemChat item={item} className={STICKY_COLUMN} /> : null}
        </div>
      </div>

      {mainCards.map(({ id, component: Card }) => (
        <Card key={id} detail={detail} />
      ))}
      {actionBar ? (
        <>
          {/* Room for the bar, so it never covers the end of the page. */}
          <div aria-hidden="true" className="h-16 shrink-0" />
          <ItemActionBar {...actionContext} />
        </>
      ) : null}
      {decisions.dialogs}
      <ScheduleDialog
        open={scheduling}
        item={item}
        version={currentVersion}
        onClose={() => setScheduling(false)}
      />
    </ItemPlayerProvider>
  );
}

function ItemTabs({
  tab,
  item,
  chatClassName,
  props,
  compareId,
  onCompare,
}: {
  tab: ItemTab;
  item: ContentItemDetail["item"];
  chatClassName: string;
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
      <TabsContent value="details">
        {tab === "details" ? <DetailsTab {...props} /> : null}
      </TabsContent>
      <TabsContent value="chat" className="flex flex-col">
        {tab === "chat" ? (
          <ItemChat
            item={item}
            className={cn("rounded-none rounded-b-xl shadow-none", chatClassName)}
          />
        ) : null}
      </TabsContent>
      <TabsContent value="post">{tab === "post" ? <PostTab {...props} /> : null}</TabsContent>
    </>
  );
}

/** The header, then cards in the layout the width will have: stage, tabs and chat. */
/**
 * The page before the item answers. The header is built like `ItemHeader`: the back link's row,
 * the series line, the title with the actions beside it (under it below `lg`) and the status row,
 * each the height of what it stands in for, so the body under it doesn't drop when it loads.
 */
function ItemPageSkeleton() {
  return (
    <>
      <div aria-hidden="true" data-skeleton="" className="flex flex-col gap-3">
        <div className="flex h-(--control-h-sm) items-center">
          <Skeleton className="h-4 w-32" />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex h-[1lh] items-center text-sm">
            <Skeleton className="h-3 w-40" />
          </div>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
            <div className="flex h-[1lh] min-w-0 flex-1 items-center text-display">
              <Skeleton className="h-7 w-96 max-w-full" />
            </div>
            <Skeleton className="h-(--control-h) w-48 rounded-md" />
          </div>
          <div className="flex h-[1lh] items-center text-sm">
            <Skeleton className="h-3 w-64 max-w-full" />
          </div>
        </div>
      </div>
      <div aria-hidden="true" style={BODY_STYLE} className="@container/item">
        <div className="grid gap-(--grid-gap) @min-[860px]/item:grid-cols-[clamp(16.5rem,30cqw,21.25rem)_minmax(0,1fr)] @min-[1240px]/item:grid-cols-[clamp(18rem,26cqw,23.75rem)_minmax(0,1fr)_var(--rail-w)]">
          <Skeleton className="h-(--stage-h) rounded-xl" />
          <Skeleton className="h-96 rounded-xl @min-[860px]/item:h-(--stage-h)" />
          <Skeleton className="hidden h-(--stage-h) rounded-xl @min-[1240px]/item:block" />
        </div>
      </div>
    </>
  );
}
