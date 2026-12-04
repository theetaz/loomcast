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
import { Link, Navigate } from "@tanstack/react-router";
import { FileQuestionIcon, HistoryIcon } from "lucide-react";
import { type CSSProperties, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { ScheduleDialog } from "@/features/composer/ScheduleDialog";
import { useContentLive } from "@/features/library/use-content-live";
import type { ReelPlayerHandle } from "@/features/player/ReelPlayer";
import { useCurrentWorkspace } from "@/features/workspace/current";
import { isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import { itemCards } from "./cards/registry";
import { DetailsTab } from "./DetailsTab";
import { useItemDecisions } from "./decisions";
import { editBlockedReason } from "./EditNotices";
import { ItemChat } from "./ItemChat";
import { ItemHeader } from "./ItemHeader";
import { ItemStage } from "./ItemStage";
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
import { ITEM_TABS, type ItemSearch, type ItemTab } from "./search";
import type { ItemTabProps } from "./tab-props";
import { useItemJob } from "./use-item-job";
import { VersionPicker } from "./VersionPicker";
import { VoiceTab } from "./VoiceTab";

/** The tabs the page shows. `video` in an old address opens `details`. */
export const PAGE_TABS = ["script", "storyboard", "voice", "details", "chat", "post"] as const;
export type ItemPageTab = (typeof PAGE_TABS)[number];

const TAB_LABELS: Record<ItemPageTab, string> = {
  script: "Script",
  storyboard: "Storyboard",
  voice: "Voice",
  details: "Details",
  chat: "Chat",
  post: "Post",
};

/** A studio video's tabs; a composed post has one, `post`. */
const PRODUCED_TABS: readonly ItemPageTab[] = ["script", "storyboard", "voice", "details"];
const COMPOSED_TABS: readonly ItemPageTab[] = ["post"];

/**
 * The tabs a version has: the production steps of a studio video, or the composed post; plus
 * Chat when the page is too narrow for the chat column.
 */
export function tabsFor(
  version: VersionArtifacts,
  { chatColumn = true }: { chatColumn?: boolean } = {},
): readonly ItemPageTab[] {
  const tabs = isComposed(version) ? COMPOSED_TABS : PRODUCED_TABS;
  return chatColumn ? tabs : [...tabs, "chat"];
}

/**
 * The tab a version opens on: the post for a composed one, else its storyboard, else its voice,
 * else the script. The video itself is always on the stage.
 */
export function defaultTab(
  version: Pick<ContentVersion, "voiceAssetId" | "hasStoryboard"> & VersionArtifacts,
): ItemPageTab {
  if (isComposed(version)) return "post";
  if (version.hasStoryboard) return "storyboard";
  if (version.voiceAssetId) return "voice";
  return "script";
}

const ADDRESS_TABS: readonly string[] = ITEM_TABS;

/** The page tab an address names: `video` (old links) reads as `details`. */
export function tabFromAddress(tab: string | undefined): ItemPageTab | undefined {
  if (tab === "video") return "details";
  return (PAGE_TABS as readonly (string | undefined)[]).includes(tab)
    ? (tab as ItemPageTab)
    : undefined;
}

/**
 * The address key for a page tab, or undefined when the address can't hold it yet; the page then
 * keeps it in its own state.
 */
export function tabToAddress(tab: ItemPageTab): ItemTab | undefined {
  if (ADDRESS_TABS.includes(tab)) return tab as ItemTab;
  if (tab === "details" && ADDRESS_TABS.includes("video")) return "video" as ItemTab;
  return undefined;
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

/** The stage's height: the viewport under the top bar, within limits. */
const BODY_STYLE: CSSProperties & Record<"--stage-h", string> = {
  "--stage-h": "clamp(26rem, calc(100dvh - var(--topbar-h) - 2 * var(--grid-gap)), 54rem)",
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
      <PageState>
        {isApiError(query.error, 404) ? (
          <EmptyState
            icon={FileQuestionIcon}
            title="Video not found"
            description="It may have been removed, or the link points somewhere else."
            action={
              <Button asChild variant="outline">
                <Link to="/w/$workspace/library" params={{ workspace: workspace.slug }}>
                  All videos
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
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // The stage player; the scene controls of the tabs drive it through this handle.
  const playerRef = useRef<ReelPlayerHandle>(null);
  const [scheduling, setScheduling] = useState(false);
  // A tab the address can't name yet (Chat), kept on the page.
  const [localTab, setLocalTab] = useState<ItemPageTab | null>(null);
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
  const renderAssetId = !isComposed(shown) && version ? version.renderAssetId : null;

  const width = useBodyWidth(bodyRef);
  const { columns, chatColumn } = bodyColumns(width, renderAssetId !== null);
  const tabs = tabsFor(shown, { chatColumn });
  // A tab left in the address from another kind of version, or Chat while the chat is a column,
  // falls back to this version's default.
  const wanted = localTab ?? tabFromAddress(search.tab);
  const tab = wanted && tabs.includes(wanted) ? wanted : defaultTab(shown);

  const canEditState = decisions.can("edit") && EDITABLE_STATES.has(item.state);
  const editBlocked = editBlockedReason({
    canEdit: canEditState,
    viewingCurrent,
    hasActiveJob: job !== null,
  });

  const changeTab = (next: ItemPageTab) => {
    const address = tabToAddress(next);
    if (address) {
      setLocalTab(null);
      onSearchChange((previous) => ({ ...previous, tab: address }));
    } else {
      setLocalTab(next);
    }
  };

  const viewVersion = (id: string) =>
    onSearchChange((previous) => ({
      ...previous,
      version: id === currentVersion.id ? undefined : id,
      compare: undefined,
    }));

  const compareWith = (id?: string) => {
    setLocalTab(null);
    onSearchChange((previous) => ({ ...previous, tab: "script", compare: id }));
  };

  const requestChanges = () => {
    const field = commentRef.current;
    if (!field) return;
    field.scrollIntoView({ block: "center" });
    field.focus();
  };

  const mainCards = itemCards("main");
  const beside = columns > 1;

  return (
    <>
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
            <ItemStage
              key={renderAssetId}
              item={item}
              version={version}
              renderAssetId={renderAssetId}
              columns={columns}
              playerRef={playerRef}
            />
          ) : null}
          <Tabs
            value={tab}
            onValueChange={(value) => changeTab(value as ItemPageTab)}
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
                chatClassName={beside ? "min-h-96 flex-1" : "h-[clamp(24rem,70dvh,40rem)]"}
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
      {item.state === "review" ? (
        // Until the header's request-changes dialog lands, the review form stays reachable here.
        <ReviewPanel
          item={item}
          versionNo={currentVersion.versionNo}
          decisions={decisions}
          reviews={reviews.data ?? []}
          commentRef={commentRef}
        />
      ) : null}
      {decisions.dialogs}
      <ScheduleDialog
        open={scheduling}
        item={item}
        version={currentVersion}
        onClose={() => setScheduling(false)}
      />
    </>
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
  tab: ItemPageTab;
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
function ItemPageSkeleton() {
  return (
    <>
      <div aria-hidden="true" className="flex flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-7 w-96 max-w-full" />
        <Skeleton className="h-4 w-64 max-w-full" />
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
