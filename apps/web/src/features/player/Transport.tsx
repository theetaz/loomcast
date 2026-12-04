import { Button } from "@loomcast/ui/components/button";
import { cn } from "@loomcast/ui/lib/cn";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MaximizeIcon,
  MinimizeIcon,
  PauseIcon,
  PlayIcon,
  RepeatIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef } from "react";
import { PLAYER_SHORTCUTS } from "./keys";
import { formatPlayerTime, PLAYBACK_RATES, playerValueText } from "./time";
import { type PlaybackEngine, type PlaybackRange, usePlayerTime } from "./use-range-playback";

/** A stretch of the video marked on the scrubber, such as a scene. */
export interface PlayerMarker {
  id: string;
  startMs: number;
  endMs: number;
  label: string;
}

const percent = (ms: number, durationMs: number) =>
  `${durationMs > 0 ? Math.min(100, Math.max(0, (ms / durationMs) * 100)) : 0}%`;

/**
 * The seek bar: a `slider` that reads "0:12 of 0:58", with a tick per marker and the range being
 * played shaded. Arrow keys reach the player's own handler (±1 s, Shift ±5 s); Home and End go to
 * the ends, Page Up and Page Down move 10 s.
 */
export function Scrubber({
  engine,
  durationMs,
  markers,
  range,
  disabled,
}: {
  engine: PlaybackEngine;
  durationMs: number;
  markers: readonly PlayerMarker[];
  range: PlaybackRange | null;
  disabled: boolean;
}) {
  const ms = usePlayerTime(engine);
  const trackRef = useRef<HTMLDivElement>(null);
  const inactive = disabled || durationMs <= 0;

  const seekAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    engine.seek(fraction * durationMs);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (inactive || event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    seekAt(event.clientX);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (inactive || !event.currentTarget.hasPointerCapture?.(event.pointerId)) return;
    seekAt(event.clientX);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (inactive || event.metaKey || event.ctrlKey || event.altKey) return;
    const moves: Record<string, () => void> = {
      Home: () => engine.seek(0),
      End: () => engine.seek(durationMs),
      PageUp: () => engine.seekBy(10_000),
      PageDown: () => engine.seekBy(-10_000),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  };

  return (
    <div
      role="slider"
      tabIndex={inactive ? -1 : 0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(durationMs / 1000)}
      aria-valuenow={Math.floor(ms / 1000)}
      aria-valuetext={playerValueText(ms, durationMs)}
      aria-disabled={inactive || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
      className={cn(
        "group/scrub relative flex h-5 w-full touch-none items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
        inactive ? "cursor-default opacity-60" : "cursor-pointer",
      )}
    >
      <div ref={trackRef} className="relative h-1 w-full rounded-full bg-foreground/15">
        {range ? (
          <div
            aria-hidden="true"
            className="absolute inset-y-0 rounded-full bg-primary/30"
            style={{
              left: percent(range.startMs, durationMs),
              width: percent(range.endMs - range.startMs, durationMs),
            }}
          />
        ) : null}
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 rounded-full bg-primary"
          style={{ width: percent(ms, durationMs) }}
        />
        {durationMs > 0
          ? markers.map((marker) => (
              <span
                key={marker.id}
                aria-hidden="true"
                data-marker=""
                className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-foreground/45"
                style={{ left: percent(marker.startMs, durationMs) }}
              />
            ))
          : null}
        <span
          aria-hidden="true"
          className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-card transition-transform group-hover/scrub:scale-110 motion-reduce:transition-none"
          style={{ left: percent(ms, durationMs) }}
        />
      </div>
    </div>
  );
}

function TimeReadout({ engine, durationMs }: { engine: PlaybackEngine; durationMs: number }) {
  const ms = usePlayerTime(engine, 250);
  return (
    <span className="whitespace-nowrap px-1 text-small text-muted-foreground tabular-nums">
      <span className="text-foreground">{formatPlayerTime(ms)}</span> /{" "}
      {formatPlayerTime(durationMs)}
    </span>
  );
}

export interface TransportProps {
  engine: PlaybackEngine;
  durationMs: number;
  playing: boolean;
  muted: boolean;
  rate: number;
  loop: boolean;
  range: PlaybackRange | null;
  markers: readonly PlayerMarker[];
  ready: boolean;
  fullscreen: boolean;
  canFullscreen: boolean;
  actions?: ReactNode;
  onRate: (rate: number) => void;
  onMute: () => void;
  onFullscreen: () => void;
}

/**
 * The footprint of `FullTransport` (the scrubber's line and one row of controls), for a player
 * whose video is still on its way: a poster with this under it is as tall as the player that
 * replaces it.
 */
export function FullTransportPlaceholder() {
  return (
    <div aria-hidden="true" data-transport-placeholder="" className="flex flex-col gap-1">
      <div className="h-5" />
      <div className="h-(--control-h-sm)" />
    </div>
  );
}

/**
 * The full controls under the frame: the scrubber, then play, the time, frame steps, loop, speed,
 * mute and full screen. The row wraps on a narrow stage.
 */
export function FullTransport({
  engine,
  durationMs,
  playing,
  muted,
  rate,
  loop,
  range,
  markers,
  ready,
  fullscreen,
  canFullscreen,
  actions,
  onRate,
  onMute,
  onFullscreen,
}: TransportProps) {
  const disabled = !ready;
  return (
    <div className="flex flex-col gap-1">
      <Scrubber
        engine={engine}
        durationMs={durationMs}
        markers={markers}
        range={range}
        disabled={disabled}
      />
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label={playing ? "Pause" : "Play"}
            aria-keyshortcuts={PLAYER_SHORTCUTS.toggle}
            title={playing ? "Pause (k)" : "Play (k)"}
            onClick={() => engine.toggle()}
          >
            {playing ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
          </Button>
          <TimeReadout engine={engine} durationMs={durationMs} />
        </div>
        <div className="flex flex-wrap items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label="Previous frame"
            aria-keyshortcuts=","
            title="Previous frame (,)"
            onClick={() => engine.stepFrame(-1)}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label="Next frame"
            aria-keyshortcuts="."
            title="Next frame (.)"
            onClick={() => engine.stepFrame(1)}
          >
            <ChevronRightIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label={range ? "Loop the range" : "Loop"}
            aria-pressed={loop}
            aria-keyshortcuts={PLAYER_SHORTCUTS.loop}
            title={range ? "Loop the range (l)" : "Loop (l)"}
            onClick={() => engine.toggleLoop()}
            className={cn(loop && "bg-accent text-foreground")}
          >
            <RepeatIcon aria-hidden="true" />
          </Button>
          <fieldset className="mx-0.5 flex items-center rounded-md bg-secondary p-0.5">
            <legend className="sr-only">Playback speed</legend>
            {PLAYBACK_RATES.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={rate === value}
                onClick={() => onRate(value)}
                className={cn(
                  "h-6 rounded-sm px-1.5 font-medium text-muted-foreground text-xs tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  rate === value ? "bg-card text-foreground shadow-card" : "hover:text-foreground",
                )}
              >
                {value}×
              </button>
            ))}
          </fieldset>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={muted ? "Unmute" : "Mute"}
            aria-keyshortcuts={PLAYER_SHORTCUTS.mute}
            title={muted ? "Unmute (m)" : "Mute (m)"}
            onClick={onMute}
          >
            {muted ? <VolumeXIcon aria-hidden="true" /> : <Volume2Icon aria-hidden="true" />}
          </Button>
          {canFullscreen ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={fullscreen ? "Exit full screen" : "Full screen"}
              aria-keyshortcuts={PLAYER_SHORTCUTS.fullscreen}
              title={fullscreen ? "Exit full screen (f)" : "Full screen (f)"}
              onClick={onFullscreen}
            >
              {fullscreen ? (
                <MinimizeIcon aria-hidden="true" />
              ) : (
                <MaximizeIcon aria-hidden="true" />
              )}
            </Button>
          ) : null}
          {actions}
        </div>
      </div>
    </div>
  );
}

/**
 * The card controls: the picture is the play button, with mute and a thin progress line. The
 * line's width is set from the time store directly, without a React render per frame.
 */
export function CompactControls({
  engine,
  durationMs,
  title,
  playing,
  muted,
  ready,
  actions,
  onMute,
}: {
  engine: PlaybackEngine;
  durationMs: number;
  title: string;
  playing: boolean;
  muted: boolean;
  ready: boolean;
  actions?: ReactNode;
  onMute: () => void;
}) {
  const lineRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const update = (ms: number) => {
      if (lineRef.current) lineRef.current.style.width = percent(ms, durationMs);
    };
    update(engine.currentMs());
    return engine.subscribe(update);
  }, [engine, durationMs]);

  return (
    <>
      <button
        type="button"
        disabled={!ready}
        aria-label={playing ? `Pause ${title}` : `Play ${title}`}
        data-player-focus=""
        aria-keyshortcuts={PLAYER_SHORTCUTS.toggle}
        onClick={() => engine.toggle()}
        className="absolute inset-0 z-10 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      />
      <div className="absolute top-2 right-2 z-20 flex items-center gap-1">{actions}</div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={muted ? "Unmute" : "Mute"}
        aria-keyshortcuts={PLAYER_SHORTCUTS.mute}
        onClick={onMute}
        className="absolute right-2 bottom-2.5 z-20 bg-black/55 text-white hover:bg-black/70 hover:text-white"
      >
        {muted ? <VolumeXIcon aria-hidden="true" /> : <Volume2Icon aria-hidden="true" />}
      </Button>
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 z-20 h-0.5 bg-white/25">
        <div ref={lineRef} className="h-full bg-white" style={{ width: "0%" }} />
      </div>
    </>
  );
}
