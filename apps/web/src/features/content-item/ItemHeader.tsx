import { CONTENT_TITLE_MAX_LENGTH, type ContentItem, type Series } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { Input } from "@loomcast/ui/components/input";
import { StatusPill } from "@loomcast/ui/components/StatusPill";
import { Tooltip, TooltipContent, TooltipTrigger } from "@loomcast/ui/components/tooltip";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CalendarPlusIcon,
  CheckIcon,
  ClapperboardIcon,
  DownloadIcon,
  EllipsisIcon,
  LinkIcon,
  MessageSquareWarningIcon,
  PencilIcon,
  SendIcon,
  ThumbsDownIcon,
  Trash2Icon,
  WandSparklesIcon,
} from "lucide-react";
import { type FormEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { DEFAULT_ORIGIN } from "@/app/nav/origin";
import { RelativeTime } from "@/components/RelativeTime";
import { DiscardMediaDialog } from "@/features/asset-archive/DiscardMediaDialog";
import { useMe } from "@/features/auth/queries";
import { formatDuration } from "@/features/library/format";
import { downloadAsset } from "@/features/player/download";
import { FormatIcon, formatLabel } from "@/features/post-formats/FormatBadge";
import { api, errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import type { ItemDecisions } from "./decisions";
import { useItemLinkOptions } from "./ItemLink";
import { assetQueryOptions, useRenameItem } from "./queries";

/** States after which a missed target no longer matters. */
const DONE_STATES = new Set(["published", "archived"]);

/** States in which an item can be put on more channels. */
const SCHEDULABLE_STATES = new Set(["approved", "scheduled"]);

/** What the actions need to know about the video beyond the item. */
export interface ItemActionContext {
  item: ContentItem;
  decisions: ItemDecisions;
  /** The current version's render, for Download video. */
  renderAssetId: string | null;
  /** Whether the current version has a voice take, for Render the video. */
  hasVoice: boolean;
  onRequestChanges: () => void;
  onSchedule: () => void;
}

/**
 * The item's title (renamed in place), its state, version, length, target date and pitch, and
 * one set of actions: at most two buttons and a menu. `nav` (the back link and the review
 * stepper) sits above. With `actionBar`, the review actions sit in the bar at the foot of the
 * screen instead (a phone-width page).
 */
export function ItemHeader({
  series,
  nav,
  actionBar = false,
  ...context
}: ItemActionContext & {
  series: Series | null;
  nav?: ReactNode;
  actionBar?: boolean;
}) {
  const { item } = context;
  const now = useNow();
  const overdue =
    item.targetAt !== null && Date.parse(item.targetAt) < now && !DONE_STATES.has(item.state);

  return (
    <header className="flex flex-col gap-3">
      {nav}
      <div className="flex min-w-0 flex-col gap-2">
        <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-sm">
          {series ? (
            <>
              <span className="min-w-0 truncate">{series.name}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          <FormatIcon format={item.format} />
          <span>{formatLabel(item.format)}</span>
        </p>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            <EditableTitle item={item} />
          </div>
          {actionBar ? null : <ItemActions {...context} />}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-sm">
          <StatusPill kind="pipeline" status={item.state} />
          <span className="tabular-nums">Version {item.versionNo}</span>
          {item.durationMs !== null ? (
            <span className="tabular-nums" title="Length">
              {formatDuration(item.durationMs)}
            </span>
          ) : null}
          {item.targetAt ? (
            <span className={cn(overdue && "text-destructive")}>
              {overdue ? "Was due" : "Due"}{" "}
              <time dateTime={item.targetAt}>{formatDateTime(item.targetAt)}</time>
            </span>
          ) : null}
          <span>
            Updated <RelativeTime value={item.updatedAt} format="relative" />
          </span>
        </div>
        {item.pitch ? <Pitch text={item.pitch} /> : null}
      </div>
    </header>
  );
}

/**
 * The pitch in two lines. When it runs longer, a More / Less button follows it; whether it
 * overflows is measured on mount and when the width changes.
 */
function Pitch({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || expanded) return;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, text]);

  return (
    <div className="mt-1 flex max-w-prose flex-col items-start gap-0.5">
      <p
        ref={ref}
        id={id}
        className={cn("text-pretty text-base text-text-2", !expanded && "line-clamp-2")}
      >
        {text}
      </p>
      {overflows || expanded ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
          className="rounded-sm font-medium text-primary text-small outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {expanded ? "Less" : "More"}
        </button>
      ) : null}
    </div>
  );
}

/** Why Approve is off while the item waits in review; null when it is on. */
export function approveHint(
  item: Pick<ContentItem, "state">,
  decisions: Pick<ItemDecisions, "can" | "hasActiveJob">,
): string | null {
  if (item.state !== "review") return null;
  if (decisions.can("approve")) return decisions.hasActiveJob ? "A job is still running." : null;
  return "Approving needs a rendered video.";
}

/** The item's buttons and its `⋯` menu, by state (one set; the menu holds the rest). */
export function ItemActions({
  item,
  decisions,
  renderAssetId,
  hasVoice,
  onRequestChanges,
  onSchedule,
  fill = false,
}: ItemActionContext & {
  /** In the phone bar: the buttons share the width. */
  fill?: boolean;
}) {
  const { can, busy, hasActiveJob } = decisions;
  const hintId = useId();
  const queryClient = useQueryClient();
  const router = useRouter();
  const linkOptions = useItemLinkOptions();
  const inReview = item.state === "review";
  const archived = item.state === "archived";
  const hint = approveHint(item, decisions);
  const isOwner = useMe().role === "owner";
  const renderAsset = useQuery({
    ...assetQueryOptions(renderAssetId ?? ""),
    enabled: renderAssetId !== null,
  });
  const [discarding, setDiscarding] = useState(false);
  // Every archived file of the item, for the item-level discard.
  const archivedFiles = useQuery({
    queryKey: ["assets", "item", item.id, "archived"],
    queryFn: async ({ signal }) => {
      const list = await api.request("content.assets", { params: { id: item.id }, signal });
      return list.items.filter((asset) => asset.status === "archived");
    },
    enabled: discarding,
  });
  const button = cn(fill && "min-w-0 flex-1");

  const buttons: ReactNode[] = [];
  if (inReview) {
    const approve = (
      <Button
        key="approve"
        type="button"
        className={button}
        disabled={!can("approve") || busy || hasActiveJob}
        aria-describedby={hint ? hintId : undefined}
        onClick={decisions.approve}
      >
        <CheckIcon aria-hidden="true" />
        Approve
      </Button>
    );
    buttons.push(
      hint ? (
        <Tooltip key="approve">
          <TooltipTrigger asChild>
            {/* A disabled button gets no pointer events; the wrapper shows the reason. */}
            <span className={cn("inline-flex", fill && "min-w-0 flex-1")}>{approve}</span>
          </TooltipTrigger>
          <TooltipContent>{hint}</TooltipContent>
        </Tooltip>
      ) : (
        approve
      ),
    );
    if (can("request_changes")) {
      buttons.push(
        <Button
          key="changes"
          type="button"
          variant="outline"
          className={button}
          disabled={busy}
          onClick={onRequestChanges}
        >
          <MessageSquareWarningIcon aria-hidden="true" />
          Request changes
        </Button>,
      );
    }
  } else if (archived) {
    if (can("restore")) {
      buttons.push(
        <Button key="restore" type="button" disabled={busy} onClick={decisions.restore}>
          <ArchiveRestoreIcon aria-hidden="true" />
          Restore
        </Button>,
      );
    }
  } else if (SCHEDULABLE_STATES.has(item.state)) {
    buttons.push(
      <Button key="schedule" type="button" disabled={busy} onClick={onSchedule}>
        <CalendarPlusIcon aria-hidden="true" />
        Schedule
      </Button>,
    );
  } else {
    if (can("submit")) {
      buttons.push(
        <Button
          key="submit"
          type="button"
          disabled={busy || hasActiveJob}
          onClick={decisions.submit}
        >
          <SendIcon aria-hidden="true" />
          Submit for review
        </Button>,
      );
    }
    if (can("produce")) {
      buttons.push(
        <Button
          key="produce"
          type="button"
          variant={buttons.length > 0 ? "outline" : "default"}
          disabled={busy || hasActiveJob}
          onClick={() => decisions.start("produce")}
        >
          <WandSparklesIcon aria-hidden="true" />
          Produce
        </Button>,
      );
    }
  }

  const canRender = can("render") && hasVoice && renderAssetId === null && !inReview;

  const copyLink = async () => {
    const href = router.buildLocation(linkOptions(item.id, DEFAULT_ORIGIN)).href;
    try {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
      toast.success("Link copied");
    } catch (error) {
      toast.error("Couldn't copy the link", { description: errorMessage(error) });
    }
  };

  const download = async () => {
    if (!renderAssetId) return;
    const asset = await queryClient.fetchQuery(assetQueryOptions(renderAssetId)).catch(() => null);
    await downloadAsset(queryClient, renderAssetId, asset?.filename ?? "video.mp4");
  };

  return (
    <div
      className={cn("flex shrink-0 flex-wrap items-center gap-1.5", fill && "w-full flex-nowrap")}
    >
      {buttons}
      {hint ? (
        <span id={hintId} className="sr-only">
          {hint}
        </span>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="icon" aria-label="More actions">
            <EllipsisIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          {canRender ? (
            <DropdownMenuItem
              disabled={busy || hasActiveJob}
              onSelect={() => decisions.start("render")}
            >
              <ClapperboardIcon aria-hidden="true" />
              Render the video
            </DropdownMenuItem>
          ) : null}
          {archived ? null : (
            <DropdownMenuItem
              disabled={!renderAssetId || renderAsset.data?.status === "discarded"}
              onSelect={() => void download()}
            >
              <DownloadIcon aria-hidden="true" />
              Download video
            </DropdownMenuItem>
          )}
          {isOwner && renderAsset.data?.status === "archived" ? (
            <DropdownMenuItem variant="destructive" onSelect={() => setDiscarding(true)}>
              <Trash2Icon aria-hidden="true" />
              Discard archived media…
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => void copyLink()}>
            <LinkIcon aria-hidden="true" />
            Copy link
          </DropdownMenuItem>
          {can("reject") || can("archive") ? <DropdownMenuSeparator /> : null}
          {can("reject") ? (
            <DropdownMenuItem
              variant="destructive"
              disabled={busy || hasActiveJob}
              onSelect={decisions.confirmReject}
            >
              <ThumbsDownIcon aria-hidden="true" />
              Reject…
            </DropdownMenuItem>
          ) : null}
          {can("archive") ? (
            <DropdownMenuItem
              variant="destructive"
              disabled={busy || hasActiveJob}
              onSelect={decisions.confirmArchive}
            >
              <ArchiveIcon aria-hidden="true" />
              Archive…
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {isOwner && renderAsset.data?.status === "archived" ? (
        <DiscardMediaDialog
          open={discarding}
          onOpenChange={setDiscarding}
          files={archivedFiles.data ?? [renderAsset.data]}
          itemId={item.id}
          itemTitle={item.title}
          rootFolderPath={null}
          driveReachable={renderAsset.data.archive?.available ?? false}
        />
      ) : null}
    </div>
  );
}

/**
 * The review actions in a bar fixed to the foot of the screen, for a phone-width page; the
 * header leaves them out meanwhile.
 */
export function ItemActionBar(context: ItemActionContext) {
  return (
    <div
      role="toolbar"
      aria-label="Review actions"
      className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur"
    >
      <ItemActions {...context} fill />
    </div>
  );
}

/** The title as a heading, or a field while it is being renamed. Enter saves, Escape cancels. */
function EditableTitle({ item }: { item: ContentItem }) {
  const rename = useRenameItem(item.id);
  const [draft, setDraft] = useState<string | null>(null);
  const inputId = useId();
  const errorId = useId();
  const editable = item.state !== "archived";

  const trimmed = draft?.trim() ?? "";
  const invalid =
    draft !== null && (trimmed.length === 0 || trimmed.length > CONTENT_TITLE_MAX_LENGTH);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft === null || invalid) return;
    if (trimmed === item.title) {
      setDraft(null);
      return;
    }
    rename.mutate(trimmed, { onSuccess: () => setDraft(null) });
  };

  if (draft !== null) {
    return (
      <form onSubmit={submit} className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="sr-only">
          Title
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            id={inputId}
            value={draft}
            autoFocus
            maxLength={CONTENT_TITLE_MAX_LENGTH + 20}
            aria-invalid={invalid || rename.isError || undefined}
            aria-describedby={rename.isError || invalid ? errorId : undefined}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setDraft(null);
              }
            }}
            className="h-(--control-h-lg) min-w-0 flex-1 text-xl font-semibold"
          />
          <Button type="submit" size="sm" disabled={invalid || rename.isPending}>
            <ButtonLabel labels={["Save", "Saving…"]}>
              {rename.isPending ? "Saving…" : "Save"}
            </ButtonLabel>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={rename.isPending}
            onClick={() => setDraft(null)}
          >
            Cancel
          </Button>
        </div>
        {invalid || rename.isError ? (
          <p id={errorId} role="alert" className="text-small text-destructive">
            {invalid
              ? `Use 1 to ${CONTENT_TITLE_MAX_LENGTH} characters.`
              : errorMessage(rename.error, "Couldn't rename it. Try again.")}
          </p>
        ) : null}
      </form>
    );
  }

  return (
    <div className="group/title flex min-w-0 items-start gap-1">
      <h1 className="min-w-0 break-words text-display">{item.title}</h1>
      {editable ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Rename"
          className="mt-1.5 shrink-0"
          onClick={() => {
            rename.reset();
            setDraft(item.title);
          }}
        >
          <PencilIcon aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
