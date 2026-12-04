import { STORYBOARD_FPS } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useAssetUrl, useMediaSource } from "@/features/content-item/asset-url";
import { assetQueryOptions } from "@/features/content-item/queries";
import { isApiError } from "@/lib/api";
import { claimPlayback, releasePlayback } from "./exclusive";
import { isTextField, PLAYER_SHORTCUTS, type PlayerKeyAction, playerKeyAction } from "./keys";
import { CompactControls, FullTransport, type PlayerMarker } from "./Transport";
import { useEngineSettings, useRangePlayback, useRangeState } from "./use-range-playback";

export type { PlayerMarker } from "./Transport";

/** What a parent can do with a player through its `ref`. */
export interface ReelPlayerHandle {
  play(): void;
  pause(): void;
  toggle(): void;
  seek(ms: number): void;
  /** Plays [startMs, endMs) and pauses at the end, or loops it. */
  playRange(startMs: number, endMs: number, options?: { loop?: boolean }): void;
  clearRange(): void;
  currentMs(): number;
  /** Whether the video is playing now. */
  isPlaying(): boolean;
  /** Subscribes to the time (once per presented frame while playing, and on play and pause). */
  subscribe(listener: (ms: number) => void): () => void;
  /** Moves focus into the player, so its keys work at once. */
  focus(): void;
}

export interface ReelPlayerProps {
  ref?: Ref<ReelPlayerHandle>;
  /** The rendered video. A caller without one does not render the player. */
  assetId: string;
  posterAssetId?: string | null;
  /** The video's title: the picture's accessible name. */
  title: string;
  /** Frames per second for frame steps; defaults to the asset's probe, else `STORYBOARD_FPS`. */
  fps?: number;
  /** `full`: the transport under the frame. `compact`: for cards. `none`: the picture only. */
  controls?: "full" | "compact" | "none";
  /** Starts playing once the link is ready. Only after a user gesture. */
  autoPlay?: boolean;
  /** Drawn over the picture, under the controls. */
  overlay?: ReactNode;
  /** Ticks on the scrubber; `[` and `]` step between them. */
  markers?: readonly PlayerMarker[];
  className?: string;
  /** Classes for the 9:16 frame, such as a different radius in a card. */
  frameClassName?: string;
  /**
   * `width` (default): the frame takes the player's width, at most `--player-max-h` tall.
   * `fill`: the frame fits the player's box both ways; give the player a height.
   */
  fit?: "width" | "fill";
  /** Extra buttons: top right over the picture in `compact`, at the end of the transport in `full`. */
  actions?: ReactNode;
}

const NO_MARKERS: readonly PlayerMarker[] = [];

type FullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

/**
 * The reel player: a 9:16 frame with the poster, an optional overlay, and its own controls (no
 * native ones, which would sit under the overlay). One video plays at a time across the app.
 * Keys work with focus anywhere in the player: Space or k play and pause, ← → move 1 s (Shift
 * 5 s), , and . step a frame, [ and ] step markers, l loops, m mutes, f goes full screen.
 */
export function ReelPlayer({
  ref,
  assetId,
  posterAssetId,
  title,
  fps,
  controls = "full",
  autoPlay = false,
  overlay,
  markers = NO_MARKERS,
  className,
  frameClassName,
  fit = "width",
  actions,
}: ReelPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const engine = useRangePlayback();
  const asset = useQuery(assetQueryOptions(assetId));
  const source = useAssetUrl(assetId);
  const poster = useAssetUrl(posterAssetId);
  useMediaSource(videoRef, source.data?.url);
  useEngineSettings(
    engine,
    fps ?? (asset.data?.probe?.fps || STORYBOARD_FPS),
    asset.data?.durationMs,
  );
  const { range, loop } = useRangeState(engine);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [elementDurationMs, setElementDurationMs] = useState(0);
  const [failed, setFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const autoPlayed = useRef(false);

  const durationMs = elementDurationMs || asset.data?.durationMs || 0;
  const ready = Boolean(source.data) && !failed;
  const processing = isApiError(source.error ?? source.failureReason, 409);
  const loadError = failed || (source.isError && !processing);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const detach = engine.attach(video);
    const onPlay = () => {
      claimPlayback(video);
      setPlaying(true);
    };
    const onPause = () => setPlaying(false);
    const onVolume = () => setMuted(video.muted);
    const onDuration = () =>
      setElementDurationMs(Number.isFinite(video.duration) ? video.duration * 1000 : 0);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onPause);
    video.addEventListener("volumechange", onVolume);
    video.addEventListener("durationchange", onDuration);
    return () => {
      detach();
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onPause);
      video.removeEventListener("volumechange", onVolume);
      video.removeEventListener("durationchange", onDuration);
      releasePlayback(video);
    };
  }, [engine]);

  // Known before the first paint, so the full-screen button is drawn with the rest of the
  // controls rather than added beside them a frame later. iOS has no element full screen; its
  // videos have their own (`webkitEnterFullscreen`, on the element's prototype).
  const [canFullscreen] = useState(
    () =>
      typeof document !== "undefined" &&
      (document.fullscreenEnabled === true ||
        typeof (HTMLVideoElement.prototype as FullscreenVideo).webkitEnterFullscreen ===
          "function"),
  );
  useEffect(() => {
    const onChange = () =>
      setFullscreen(frameRef.current !== null && document.fullscreenElement === frameRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const url = source.data?.url;
  useEffect(() => {
    if (!autoPlay || !url || autoPlayed.current) return;
    autoPlayed.current = true;
    engine.play();
  }, [autoPlay, url, engine]);

  useImperativeHandle(
    ref,
    () => ({
      play: () => engine.play(),
      pause: () => engine.pause(),
      toggle: () => engine.toggle(),
      seek: (ms) => engine.seek(ms),
      playRange: (startMs, endMs, options) => engine.playRange(startMs, endMs, options),
      clearRange: () => engine.clearRange(),
      currentMs: () => engine.currentMs(),
      isPlaying: () => engine.isPlaying(),
      subscribe: (listener) => engine.subscribe(listener),
      focus: () => {
        const target =
          frameRef.current?.querySelector<HTMLElement>("[data-player-focus]") ?? videoRef.current;
        target?.focus();
      },
    }),
    [engine],
  );

  const toggleMute = () => {
    const video = videoRef.current;
    if (video) video.muted = !video.muted;
  };

  const changeRate = (next: number) => {
    setRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  const toggleFullscreen = () => {
    const frame = frameRef.current;
    if (!frame) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
      return;
    }
    if (document.fullscreenEnabled && typeof frame.requestFullscreen === "function") {
      void frame.requestFullscreen().catch(() => {});
      videoRef.current?.focus();
      return;
    }
    // iPhone Safari has no element full screen; its own video full screen drops the overlay.
    (videoRef.current as FullscreenVideo | null)?.webkitEnterFullscreen?.();
  };

  const stepMarker = (direction: -1 | 1) => {
    if (markers.length === 0) return;
    const now = engine.currentMs();
    const starts = markers.map((marker) => marker.startMs).sort((a, b) => a - b);
    // A press just after a marker's start goes to the one before, as in other players.
    const target =
      direction === 1
        ? starts.find((start) => start > now + 1)
        : starts.filter((start) => start < now - 250).at(-1);
    if (target !== undefined) engine.seek(target);
    else if (direction === -1) engine.seek(0);
  };

  const run = (action: PlayerKeyAction) => {
    switch (action.type) {
      case "toggle":
        return engine.toggle();
      case "seekBy":
        return engine.seekBy(action.ms);
      case "frame":
        return engine.stepFrame(action.direction);
      case "marker":
        return stepMarker(action.direction);
      case "loop":
        return engine.toggleLoop();
      case "mute":
        return toggleMute();
      case "fullscreen":
        return toggleFullscreen();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isTextField(event.target)) return;
    const action = playerKeyAction(event);
    if (!action) return;
    // Space and Enter on a button press that button, as everywhere else.
    const target = event.target as HTMLElement;
    if (event.key === " " && target.closest("button") && target !== videoRef.current) return;
    if (!ready && action.type !== "mute" && action.type !== "fullscreen") return;
    event.preventDefault();
    run(action);
  };

  const frameSize =
    fit === "fill"
      ? { height: "min(100cqh, calc(100cqw * 16 / 9))" }
      : { width: "min(100%, calc(var(--player-max-h, 100svh) * 9 / 16))" };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys come from the focused controls and video inside.
    <div
      data-slot="reel-player"
      onKeyDown={onKeyDown}
      className={cn("flex min-h-0 min-w-0 flex-col gap-2", className)}
    >
      <div
        className={cn(
          fit === "fill"
            ? "grid min-h-0 flex-1 place-items-center [container-type:size]"
            : "flex justify-center",
        )}
      >
        <div
          ref={frameRef}
          style={frameSize}
          className={cn(
            "relative grid aspect-reel place-items-center overflow-hidden rounded-xl bg-media shadow-media [container-type:size] [&:fullscreen]:rounded-none [&:fullscreen]:bg-black",
            frameClassName,
          )}
        >
          <div
            className="relative aspect-reel"
            style={{ height: "min(100cqh, calc(100cqw * 16 / 9))" }}
          >
            {/* biome-ignore lint/a11y/useMediaCaption: renders burn their captions into the picture. */}
            <video
              ref={videoRef}
              playsInline
              preload="metadata"
              poster={poster.data?.url}
              aria-label={title}
              aria-keyshortcuts={PLAYER_SHORTCUTS.frame}
              tabIndex={controls === "compact" ? -1 : 0}
              data-player-focus={controls === "compact" ? undefined : ""}
              onError={() => source.data && setFailed(true)}
              onLoadedMetadata={(event) => {
                setFailed(false);
                event.currentTarget.playbackRate = rate;
              }}
              className="absolute inset-0 size-full object-contain outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
            {source.isPending && !processing ? (
              <div
                aria-hidden="true"
                className="absolute inset-0 animate-pulse bg-white/5 motion-reduce:animate-none"
              />
            ) : null}
            {overlay ? <div className="pointer-events-none absolute inset-0">{overlay}</div> : null}
            {controls === "compact" ? (
              <CompactControls
                engine={engine}
                durationMs={durationMs}
                title={title}
                playing={playing}
                muted={muted}
                ready={ready}
                actions={actions}
                onMute={toggleMute}
              />
            ) : null}
            {processing ? (
              <p className="absolute inset-x-0 bottom-0 z-30 bg-black/60 px-3 py-2 text-center text-small text-white">
                The video is still being processed.
              </p>
            ) : null}
            {loadError && controls === "compact" ? (
              <LoadError
                className="absolute inset-x-0 bottom-0 z-30 bg-black/70 px-3 py-2 text-white"
                onRetry={() => {
                  setFailed(false);
                  void source.refetch();
                }}
              />
            ) : null}
          </div>
        </div>
      </div>
      {loadError && controls !== "compact" ? (
        <LoadError
          className="text-destructive"
          onRetry={() => {
            setFailed(false);
            void source.refetch();
          }}
        />
      ) : null}
      {controls === "full" ? (
        <FullTransport
          engine={engine}
          durationMs={durationMs}
          playing={playing}
          muted={muted}
          rate={rate}
          loop={loop}
          range={range}
          markers={markers}
          ready={ready}
          fullscreen={fullscreen}
          canFullscreen={canFullscreen}
          actions={actions}
          onRate={changeRate}
          onMute={toggleMute}
          onFullscreen={toggleFullscreen}
        />
      ) : null}
    </div>
  );
}

function LoadError({ className, onRetry }: { className?: string; onRetry: () => void }) {
  return (
    <p role="alert" className={cn("flex items-center gap-1.5 text-small", className)}>
      <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
      The video couldn't be loaded.
      <button type="button" className="underline" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}
