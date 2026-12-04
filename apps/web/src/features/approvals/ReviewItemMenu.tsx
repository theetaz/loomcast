import type { ApprovalItem } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@loomcast/ui/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  ArchiveIcon,
  CheckIcon,
  DownloadIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  LinkIcon,
  MessageSquareWarningIcon,
  PlayIcon,
  SquareArrowOutUpRightIcon,
  ThumbsDownIcon,
} from "lucide-react";
import type { ComponentType, ReactElement, ReactNode } from "react";
import { toast } from "sonner";
import { useItemLinkOptions } from "@/features/content-item/ItemLink";
import { assetQueryOptions, contentItemQueryOptions } from "@/features/content-item/queries";
import { downloadAsset } from "@/features/player/download";
import type { ReviewActions } from "./review-actions";

/** The item, separator and shortcut of a menu: the dropdown's or the context menu's. */
export interface MenuKit {
  Item: ComponentType<{
    onSelect?: (event: Event) => void;
    disabled?: boolean;
    variant?: "default" | "destructive";
    children?: ReactNode;
  }>;
  Separator: ComponentType;
  Shortcut: ComponentType<{ children?: ReactNode }>;
}

const DROPDOWN_KIT: MenuKit = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Shortcut: DropdownMenuShortcut,
};

const CONTEXT_KIT: MenuKit = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  Shortcut: ContextMenuShortcut,
};

/** The video page's address from the Review page, and the same as an absolute link. */
function useReviewItemHref(itemId: string) {
  const router = useRouter();
  const linkOptions = useItemLinkOptions();
  const options = linkOptions(itemId, { key: "review" });
  return {
    options,
    href: () => router.buildLocation(options as Parameters<typeof router.buildLocation>[0]).href,
  };
}

/**
 * Every action on a video in review, defined once and drawn with either menu's parts. The menu
 * reads the video's detail when it opens (usually cached from a hover), for its render.
 */
export function ReviewMenuItems({
  kit,
  entry,
  actions,
  omit = [],
}: {
  kit: MenuKit;
  entry: ApprovalItem;
  actions: ReviewActions;
  /** Items left out: Watch inside the player itself. */
  omit?: readonly "watch"[];
}) {
  const { Item, Separator, Shortcut } = kit;
  const { item } = entry;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { options, href } = useReviewItemHref(item.id);
  const detail = useQuery(contentItemQueryOptions(item.id));
  const renderId = detail.data?.currentVersion.renderAssetId ?? null;
  // Until the detail has loaded, Watch opens the player, which says what it finds.
  const playable = detail.data === undefined || renderId !== null;
  const pending = actions.isPending(item.id);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(new URL(href(), window.location.origin).href);
      toast.success("Link copied", { description: item.title });
    } catch {
      toast.error("Couldn't copy the link");
    }
  };

  const download = async () => {
    if (!renderId) return;
    const asset = await queryClient.fetchQuery(assetQueryOptions(renderId)).catch(() => null);
    await downloadAsset(queryClient, renderId, asset?.filename ?? `${item.title}.mp4`);
  };

  return (
    <>
      {omit.includes("watch") ? null : (
        <Item disabled={!playable} onSelect={() => actions.watch(item)}>
          <PlayIcon aria-hidden="true" />
          Watch
          <Shortcut>Space</Shortcut>
        </Item>
      )}
      <Item onSelect={() => void navigate(options)}>
        <ExternalLinkIcon aria-hidden="true" />
        Open
        <Shortcut>Enter</Shortcut>
      </Item>
      <Item onSelect={() => window.open(href(), "_blank", "noopener")}>
        <SquareArrowOutUpRightIcon aria-hidden="true" />
        Open in new tab
      </Item>
      <Separator />
      <Item disabled={pending} onSelect={() => actions.approve(item)}>
        <CheckIcon aria-hidden="true" />
        Approve
      </Item>
      <Item disabled={pending} onSelect={() => actions.requestChanges(item)}>
        <MessageSquareWarningIcon aria-hidden="true" />
        Request changes…
      </Item>
      <Separator />
      <Item onSelect={() => void copyLink()}>
        <LinkIcon aria-hidden="true" />
        Copy link
      </Item>
      <Item disabled={!renderId} onSelect={() => void download()}>
        <DownloadIcon aria-hidden="true" />
        Download video
      </Item>
      <Separator />
      <Item variant="destructive" disabled={pending} onSelect={() => actions.reject(item)}>
        <ThumbsDownIcon aria-hidden="true" />
        Reject…
      </Item>
      <Item variant="destructive" disabled={pending} onSelect={() => actions.archive(item)}>
        <ArchiveIcon aria-hidden="true" />
        Archive…
      </Item>
    </>
  );
}

/** The `⋯` button of a row or card. */
export function ReviewRowMenu({
  entry,
  actions,
  omit,
  className,
}: {
  entry: ApprovalItem;
  actions: ReviewActions;
  omit?: readonly "watch"[];
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Actions for ${entry.item.title}`}
          data-review-menu-trigger=""
          className={className}
        >
          <EllipsisIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <ReviewMenuItems kit={DROPDOWN_KIT} entry={entry} actions={actions} omit={omit} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The same menu on right-click, Shift+F10, the Menu key or a long press anywhere on a row or
 * card. The child is the row or card itself.
 */
export function ReviewContextMenu({
  entry,
  actions,
  children,
}: {
  entry: ApprovalItem;
  actions: ReviewActions;
  children: ReactElement;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent aria-label={`Actions for ${entry.item.title}`}>
        <ReviewMenuItems kit={CONTEXT_KIT} entry={entry} actions={actions} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * For a part of a row or card whose own right-click belongs to the browser (a playing video, a
 * text field): the event stops here, so the row's menu does not open and the native one does.
 */
export function keepNativeContextMenu(event: { target: EventTarget; stopPropagation(): void }) {
  if (event.target instanceof Element && event.target.closest("video, input, textarea")) {
    event.stopPropagation();
  }
}
