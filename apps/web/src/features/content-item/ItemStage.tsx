import type { ContentItem, ContentVersion } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import type { CSSProperties, Ref } from "react";
import { PreviewPlayer } from "@/features/player/PreviewPlayer";
import type { ReelPlayerHandle } from "@/features/player/ReelPlayer";
import { useCurrentWorkspace } from "@/features/workspace/current";

/** Below the stage frame on one column, the player is at most this tall. */
const ONE_COLUMN_PLAYER: CSSProperties & Record<"--player-max-h", string> = {
  "--player-max-h": "70svh",
};

/**
 * The player beside the tabs: the version's render with the platform previews. Beside other
 * columns it is a sticky card exactly `--stage-h` tall, so it fills the viewport as the page
 * scrolls and stops level with the tabs card; on one column it flows with the page.
 */
export function ItemStage({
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
  /** Scenes, as ticks on the scrubber that `[` and `]` step between. */
  markers?: readonly { id: string; index: number; startMs: number; endMs: number }[];
}) {
  const workspace = useCurrentWorkspace();
  const beside = columns > 1;
  return (
    <section
      aria-label="Video"
      style={beside ? undefined : ONE_COLUMN_PLAYER}
      className={cn(
        "flex min-w-0 flex-col rounded-xl bg-card p-(--card-pad) shadow-card",
        beside && "sticky top-[calc(var(--topbar-h)+var(--grid-gap))] h-(--stage-h)",
      )}
    >
      <PreviewPlayer
        ref={playerRef}
        assetId={renderAssetId}
        posterAssetId={version.posterAssetId}
        title={item.title}
        workspace={workspace}
        caption={version.caption ?? version.script?.caption ?? item.title}
        fit={beside ? "fill" : "width"}
        markers={markers?.map((scene) => ({
          id: scene.id,
          startMs: scene.startMs,
          endMs: scene.endMs,
          label: `Scene ${scene.index + 1}`,
        }))}
        className={cn(beside && "flex-1")}
        playerClassName={cn(beside && "flex-1")}
      />
    </section>
  );
}
