import { Tooltip, TooltipContent, TooltipTrigger } from "@loomcast/ui/components/tooltip";
import { cn } from "@loomcast/ui/lib/cn";
import { useEffect, useRef } from "react";
import type { Scene } from "@/features/player/scenes";
import { useItemPlayer } from "./player-context";
import { formatClock, formatLength } from "./timing";

const sceneNumber = (index: number) => String(index + 1).padStart(2, "0");

/**
 * The scenes on one line, each as wide as it is long. The playing one is tinted and fills with its
 * progress (set from the time store, with no React render per frame). A click plays the scene;
 * without a render the strip only shows the timing.
 */
export function SceneStrip({
  scenes,
  loop,
  onPlay,
}: {
  scenes: readonly Scene[];
  loop: boolean;
  onPlay: (scene: Scene) => void;
}) {
  const player = useItemPlayer();
  const active = player.useActiveScene();
  const fill = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const scene = scenes[active];
    if (!scene || !player.available) return;
    const update = (ms: number) => {
      if (!fill.current) return;
      const progress = (ms - scene.startMs) / Math.max(1, scene.endMs - scene.startMs);
      fill.current.style.width = `${Math.min(100, Math.max(0, progress * 100))}%`;
    };
    update(player.currentMs());
    return player.handle.subscribe(update);
  }, [active, scenes, player]);

  return (
    <fieldset aria-label="Scenes on the timeline" className="m-0 flex min-w-0 gap-0.5 border-0 p-0">
      {scenes.map((scene, index) => {
        const playing = index === active && player.available;
        const span = `${formatClock(scene.startMs)}–${formatClock(scene.endMs)}`;
        const tip = `${sceneNumber(index)} · ${span} · ${formatLength(scene.endMs - scene.startMs)}`;
        const block = (
          <button
            key={scene.id}
            type="button"
            disabled={!player.available}
            aria-label={`Play scene ${index + 1}, ${formatClock(scene.startMs)} to ${formatClock(scene.endMs)}${loop ? ", looping" : ""}`}
            aria-current={playing ? "true" : undefined}
            onClick={() => onPlay(scene)}
            style={{ flexGrow: Math.max(1, scene.endMs - scene.startMs) }}
            className={cn(
              "@container relative h-8 min-w-1.5 basis-0 overflow-hidden rounded-sm bg-secondary text-2xs text-muted-foreground tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
              player.available && "hover:bg-accent",
              playing && "bg-primary/25 text-foreground hover:bg-primary/30",
            )}
          >
            {playing ? (
              <span
                ref={fill}
                aria-hidden="true"
                className="absolute inset-y-0 left-0 bg-primary/60"
                style={{ width: "0%" }}
              />
            ) : null}
            <span aria-hidden="true" className="relative hidden @min-[1.75rem]:inline">
              {index + 1}
            </span>
          </button>
        );
        return (
          <Tooltip key={scene.id}>
            <TooltipTrigger asChild>{block}</TooltipTrigger>
            <TooltipContent>{tip}</TooltipContent>
          </Tooltip>
        );
      })}
    </fieldset>
  );
}
