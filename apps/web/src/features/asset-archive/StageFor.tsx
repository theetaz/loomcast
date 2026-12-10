import type { ContentItem, ContentVersion } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type Ref, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useMe } from "@/features/auth/queries";
import { ItemStage } from "@/features/content-item/ItemStage";
import { assetQueryOptions, itemKeys } from "@/features/content-item/queries";
import type { ReelPlayerHandle } from "@/features/player/ReelPlayer";
import { useLiveEvent } from "@/lib/live";
import { ArchivedStage } from "./ArchivedStage";

/**
 * The item page's stage for its render: the player while the video is on the server, the archived
 * stage once it moved to Google Drive or was discarded, and a frame-shaped placeholder while the
 * asset loads. A restore that finishes swaps the player back in the same box.
 */
export function StageFor({
  item,
  version,
  renderAssetId,
  columns,
  playerRef,
  markers,
}: {
  item: ContentItem;
  version: ContentVersion;
  renderAssetId: string;
  columns: number;
  playerRef: Ref<ReelPlayerHandle>;
  markers?: readonly { id: string; index: number; startMs: number; endMs: number }[];
}) {
  const me = useMe();
  const queryClient = useQueryClient();
  const asset = useQuery(assetQueryOptions(renderAssetId));
  const status = asset.data?.status;
  const previous = useRef(status);

  useLiveEvent("asset.updated", ({ payload }) => {
    if (payload.asset.id === renderAssetId) {
      void queryClient.invalidateQueries({ queryKey: itemKeys.asset(renderAssetId) });
    }
  });

  useEffect(() => {
    if (previous.current === "archived" && status === "ready") {
      toast.success("Video restored", {
        description: "It plays here again. The copy in Google Drive stays.",
      });
    }
    previous.current = status;
  }, [status]);

  // Most videos are on the server: the player starts at once unless the item's preview says its
  // video was archived or discarded, in which case the stage waits for the asset.
  if (asset.isPending && (item.preview?.archive ?? null) === null) {
    return (
      <ItemStage
        item={item}
        version={version}
        renderAssetId={renderAssetId}
        columns={columns}
        playerRef={playerRef}
        markers={markers}
      />
    );
  }
  if (asset.isPending) {
    return (
      <section
        aria-label="Video"
        aria-busy="true"
        className={cn(
          "flex min-w-0 flex-col gap-3 rounded-xl bg-card p-(--card-pad) shadow-card",
          columns > 1 && "sticky top-[calc(var(--topbar-h)+var(--grid-gap))] h-(--stage-h)",
        )}
      >
        <Skeleton className={cn("rounded-lg", columns > 1 ? "flex-1" : "aspect-reel w-full")} />
        <Skeleton className="h-(--control-h) w-full" />
      </section>
    );
  }
  if (status === "archived" || status === "discarded") {
    return (
      <ArchivedStage
        item={item}
        asset={asset.data as NonNullable<typeof asset.data>}
        columns={columns}
        role={me.role}
        playerRef={playerRef}
      />
    );
  }
  return (
    <ItemStage
      item={item}
      version={version}
      renderAssetId={renderAssetId}
      columns={columns}
      playerRef={playerRef}
      markers={markers}
    />
  );
}
