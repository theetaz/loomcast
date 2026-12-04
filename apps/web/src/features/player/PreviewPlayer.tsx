import type { Platform } from "@loomcast/contracts";
import { Badge } from "@loomcast/ui/components/badge";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { channelsQueryOptions } from "@/features/channels/queries";
import { PlatformOverlay } from "./PlatformOverlay";
import { PreviewSwitcher, usePreviewChoice } from "./PreviewSwitcher";
import { type PlatformSpec, SPECS, STANDING_LABELS, safeAreaSentence } from "./platform-specs";
import { ReelPlayer, type ReelPlayerProps } from "./ReelPlayer";

export interface PreviewPlayerProps
  extends Omit<ReelPlayerProps, "overlay" | "controls" | "className"> {
  /** The workspace whose channel names the account in the interface. */
  workspace: { id: string; name: string };
  /** The post caption the interface shows. */
  caption: string;
  /** Platforms the video has an open post on; marked "scheduled" in the switcher. */
  scheduled?: readonly Platform[];
  className?: string;
  /** Classes for the player itself, such as `flex-1` on the stage. */
  playerClassName?: string;
}

/** The account name an app would show: the workspace's channel there, else the workspace. */
function useHandle(workspace: PreviewPlayerProps["workspace"], spec: PlatformSpec | null): string {
  const channels = useQuery({
    ...channelsQueryOptions(workspace.id),
    enabled: spec?.publishes != null,
  });
  if (!spec?.publishes) return workspace.name;
  const channel = channels.data?.items.find((entry) => entry.platform === spec.publishes);
  return channel ? (channel.username ?? channel.displayName) : workspace.name;
}

/**
 * The full player with platform previews: the switcher above the frame, the chosen app's
 * interface and safe area over the picture, and under the transport, in words, where to keep text
 * with how sure the figures are.
 */
export function PreviewPlayer({
  workspace,
  caption,
  scheduled,
  className,
  playerClassName,
  ...player
}: PreviewPlayerProps) {
  const { choice, choose, layers, setLayers } = usePreviewChoice();
  const spec = choice === "clean" ? null : SPECS[choice];
  const handle = useHandle(workspace, spec);

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-col gap-3", className)}>
      <PreviewSwitcher
        choice={choice}
        layers={layers}
        scheduled={scheduled}
        onChoose={choose}
        onLayers={setLayers}
      />
      <ReelPlayer
        {...player}
        controls="full"
        className={playerClassName}
        overlay={
          spec ? (
            <PlatformOverlay
              spec={spec}
              layers={{ chrome: layers.chrome && spec.chrome !== null, safe: layers.safe }}
              handle={handle}
              caption={caption}
            />
          ) : null
        }
      />
      {spec ? (
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-muted-foreground text-small">
          <span className="min-w-0">{safeAreaSentence(spec)}</span>
          <Badge variant="secondary" title={spec.note}>
            {STANDING_LABELS[spec.standing]}
          </Badge>
        </p>
      ) : null}
    </div>
  );
}
