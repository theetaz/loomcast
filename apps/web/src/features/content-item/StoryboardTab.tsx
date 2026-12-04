import type { Storyboard, StoryboardFrame } from "@loomcast/contracts";
import { StoryboardSchema } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { Input } from "@loomcast/ui/components/input";
import { Toggle } from "@loomcast/ui/components/toggle";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import {
  EllipsisIcon,
  LayoutPanelTopIcon,
  LinkIcon,
  ListVideoIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  RepeatIcon,
  ScissorsIcon,
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { DEFAULT_ORIGIN } from "@/app/nav/origin";
import { EmptyState } from "@/components/EmptyState";
import type { Scene } from "@/features/player/scenes";
import { errorMessage } from "@/lib/api";
import { EditConflictBanner, EditError, isEditConflict } from "./EditNotices";
import { useItemLinkOptions } from "./ItemLink";
import { useItemPlayer } from "./player-context";
import { assetQueryOptions, contentItemQueryOptions, useEditVersion } from "./queries";
import { SceneStrip } from "./SceneStrip";
import type { ItemTabProps } from "./tab-props";
import { formatClock, formatLength, formatSeconds, parseCardId } from "./timing";
import { useSceneClip } from "./use-scene-clip";

/** The user scrolled the page this recently: the playing row does not pull the view. */
const USER_SCROLL_HOLD_MS = 3000;

const sceneNumber = (index: number) => String(index + 1).padStart(2, "0");

/**
 * The storyboard as scenes that drive the stage player: a strip of the scenes at their lengths,
 * then one row per frame with its start (a seek), its length, its card, the line it plays over
 * and its slots. Play plays the scene's range, once or looping; the playing row is marked and
 * kept in view. Editing a frame's slots saves a new version.
 */
export function StoryboardTab({
  detail,
  version,
  canEdit,
  editBlocked,
  decisions,
  viewingCurrent,
  sceneId,
}: ItemTabProps) {
  const [editingFrame, setEditingFrame] = useState<string | null>(null);
  const [loop, setLoop] = useState(false);
  const player = useItemPlayer();
  const storyboard = version.storyboard;
  const render = useQuery({
    ...assetQueryOptions(version.renderAssetId ?? ""),
    enabled: version.renderAssetId !== null,
  });

  if (!storyboard) {
    return (
      <EmptyState
        size="compact"
        icon={LayoutPanelTopIcon}
        title="No storyboard yet"
        description="The studio agent sets each segment of the script to a card from the format's style."
        action={
          decisions.can("storyboard") && viewingCurrent ? (
            <Button
              type="button"
              disabled={decisions.busy || decisions.hasActiveJob}
              onClick={() => decisions.start("storyboard")}
            >
              Lay out the storyboard
            </Button>
          ) : null
        }
      />
    );
  }

  const totalMs = storyboard.frames.at(-1)?.endMs ?? 0;
  const renderMs = render.data?.durationMs ?? null;
  const differs = renderMs !== null && Math.abs(renderMs - totalMs) >= 500;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-divider border-b px-4 py-2.5 text-small text-muted-foreground">
        <span className="font-mono text-mono text-text-2">{storyboard.styleId}</span>
        <span aria-hidden="true">·</span>
        <span>{storyboard.frames.length} scenes</span>
        <span aria-hidden="true">·</span>
        <span>{formatSeconds(totalMs)}</span>
        <span aria-hidden="true">·</span>
        <span>
          {storyboard.aspect} at {storyboard.fps} fps
        </span>
        {!canEdit && editBlocked && viewingCurrent ? (
          <span className="text-muted-foreground">· {editBlocked}</span>
        ) : null}
        {player.available ? (
          <Toggle
            size="sm"
            variant="outline"
            pressed={loop}
            onPressedChange={setLoop}
            aria-keyshortcuts="l"
            className="ml-auto"
          >
            <RepeatIcon aria-hidden="true" />
            Loop scene
          </Toggle>
        ) : null}
      </div>
      <Scenes
        detail={detail}
        version={version}
        storyboard={storyboard}
        loop={loop}
        onLoop={setLoop}
        canEdit={canEdit}
        editingFrame={editingFrame}
        onEdit={setEditingFrame}
        sceneId={sceneId}
        note={
          !player.available
            ? "Play scenes once the video is rendered."
            : differs
              ? `Scene times come from the storyboard (${formatSeconds(totalMs)}); the render is ${formatSeconds(renderMs ?? 0)}.`
              : null
        }
      />
    </div>
  );
}

function Scenes({
  detail,
  version,
  storyboard,
  loop,
  onLoop,
  canEdit,
  editingFrame,
  onEdit,
  sceneId,
  note,
}: {
  detail: ItemTabProps["detail"];
  version: ItemTabProps["version"];
  storyboard: Storyboard;
  loop: boolean;
  onLoop: (loop: boolean) => void;
  canEdit: boolean;
  editingFrame: string | null;
  onEdit: (frameId: string | null) => void;
  sceneId: string | undefined;
  note: string | null;
}) {
  const player = useItemPlayer();
  const active = player.useActiveScene();
  const playing = player.usePlaying();
  const list = useRef<HTMLOListElement>(null);
  const lastUserScroll = useRef(0);
  const opened = useRef<string | null>(null);
  const linkOptions = useItemLinkOptions();
  const router = useRouter();
  const scenes = player.scenes;
  const downloadClip = useSceneClip(detail.item, version);
  const segments = new Map(version.script?.segments.map((segment) => [segment.id, segment]) ?? []);

  // Scrolling by hand holds the view for a moment: playback does not pull it back.
  useEffect(() => {
    const mark = () => {
      lastUserScroll.current = Date.now();
    };
    window.addEventListener("wheel", mark, { passive: true });
    window.addEventListener("touchmove", mark, { passive: true });
    return () => {
      window.removeEventListener("wheel", mark);
      window.removeEventListener("touchmove", mark);
    };
  }, []);

  // When playback crosses into a scene, keep its row in view.
  useEffect(() => {
    if (!playing || active < 0) return;
    if (Date.now() - lastUserScroll.current < USER_SCROLL_HOLD_MS) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-scene-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, playing]);

  // `?scene=` opens on that scene: its row in view, the player there and paused.
  useEffect(() => {
    if (!sceneId || opened.current === sceneId) return;
    const scene = scenes.find((entry) => entry.id === sceneId);
    if (!scene) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-scene-id="${CSS.escape(sceneId)}"]`)
      ?.scrollIntoView({ block: "center" });
    if (!player.ready) return;
    opened.current = sceneId;
    player.handle.pause();
    player.handle.seek(scene.startMs);
  }, [sceneId, scenes, player]);

  const playScene = (scene: Scene, options: { loop?: boolean } = {}) => {
    if (active === scene.index && playing) {
      player.handle.pause();
      return;
    }
    player.handle.playRange(scene.startMs, scene.endMs, { loop: options.loop ?? loop });
  };

  const copyLink = async (scene: Scene) => {
    const href = router.buildLocation(
      linkOptions(detail.item.id, DEFAULT_ORIGIN, { tab: "storyboard", scene: scene.id }),
    ).href;
    try {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
      toast.success("Link copied", { description: `Scene ${scene.index + 1}` });
    } catch (error) {
      toast.error("Couldn't copy the link", { description: errorMessage(error) });
    }
  };

  // ↑ ↓ Home End move between the rows' play buttons; l loops.
  const onRowKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const buttons = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>("[data-scene-play]") ?? [],
    );
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const go = (index: number) => {
      event.preventDefault();
      buttons[Math.min(buttons.length - 1, Math.max(0, index))]?.focus();
    };
    if (event.key === "ArrowDown") go(at + 1);
    else if (event.key === "ArrowUp") go(at - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(buttons.length - 1);
    else if (event.key === "l" && !event.shiftKey) {
      event.preventDefault();
      onLoop(!loop);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-1.5 border-divider border-b px-4 py-3">
        <SceneStrip scenes={scenes} loop={loop} onPlay={(scene) => playScene(scene)} />
        {note ? <p className="text-small text-muted-foreground">{note}</p> : null}
      </div>
      <ol
        ref={list}
        aria-label="Scenes"
        onKeyDown={onRowKeys}
        className="@container/scenes flex flex-col"
      >
        {storyboard.frames.map((frame, index) => {
          const scene = scenes[index];
          if (!scene) return null;
          return (
            <SceneRow
              key={frame.id}
              scene={scene}
              frame={frame}
              segmentText={segments.get(frame.segmentId)?.text}
              active={player.available && active === index}
              playing={player.available && active === index && playing}
              loop={loop}
              available={player.available}
              canEdit={canEdit}
              editing={editingFrame === frame.id}
              onPlay={(options) => playScene(scene, options)}
              onPlayFrom={() => {
                player.handle.clearRange();
                player.handle.seek(scene.startMs);
                player.handle.play();
              }}
              onSeek={() => player.handle.seek(scene.startMs)}
              onCopyLink={() => void copyLink(scene)}
              onDownloadClip={() => void downloadClip(scene)}
              onEdit={() => onEdit(frame.id)}
              onDone={() => onEdit(null)}
              storyboard={storyboard}
              itemId={detail.item.id}
              baseVersionId={version.id}
              currentVersionId={detail.currentVersion.id}
            />
          );
        })}
      </ol>
    </>
  );
}

function SceneRow({
  scene,
  frame,
  segmentText,
  active,
  playing,
  loop,
  available,
  canEdit,
  editing,
  onPlay,
  onPlayFrom,
  onSeek,
  onCopyLink,
  onDownloadClip,
  onEdit,
  onDone,
  storyboard,
  itemId,
  baseVersionId,
  currentVersionId,
}: {
  scene: Scene;
  frame: StoryboardFrame;
  segmentText: string | undefined;
  active: boolean;
  playing: boolean;
  loop: boolean;
  available: boolean;
  canEdit: boolean;
  editing: boolean;
  onPlay: (options?: { loop?: boolean }) => void;
  onPlayFrom: () => void;
  onSeek: () => void;
  onCopyLink: () => void;
  onDownloadClip: () => void;
  onEdit: () => void;
  onDone: () => void;
  storyboard: Storyboard;
  itemId: string;
  baseVersionId: string;
  currentVersionId: string;
}) {
  const card = parseCardId(frame.cardId);
  const slots = Object.entries(frame.slots);
  const number = scene.index + 1;
  const start = formatClock(scene.startMs);
  const end = formatClock(scene.endMs);
  const length = formatLength(scene.endMs - scene.startMs);
  const canEditSlots = canEdit && slots.length > 0;

  return (
    <li
      data-scene-id={scene.id}
      data-scene-index={scene.index}
      aria-current={active ? "true" : undefined}
      aria-label={`Scene ${number}, ${start} to ${end}, ${length}`}
      title={`${frame.cardId} · ${frame.segmentId}`}
      className={cn(
        "relative grid grid-cols-[2ch_1.75rem_6.5ch_4.5rem_minmax(0,1fr)_1.75rem] items-start gap-x-2 gap-y-1 border-divider border-t px-4 py-3 first:border-t-0",
        active && "bg-accent-soft/60 dark:bg-accent-soft/30",
      )}
    >
      {active ? (
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-primary" />
      ) : null}
      <span className="pt-1 font-medium font-mono text-mono text-muted-foreground tabular-nums">
        {sceneNumber(scene.index)}
      </span>
      {available ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-scene-play=""
          aria-label={playing ? `Pause scene ${number}` : `Play scene ${number}`}
          aria-keyshortcuts="ArrowUp ArrowDown l"
          onClick={() => onPlay()}
        >
          {playing ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
        </Button>
      ) : (
        <span aria-hidden="true" />
      )}
      {available ? (
        <button
          type="button"
          aria-label={`Seek to ${start}`}
          title={scene.measured ? undefined : "Estimated from the word count"}
          onClick={onSeek}
          className="h-(--control-h-sm) rounded-sm text-left font-mono text-foreground text-mono tabular-nums outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {scene.measured ? "" : "~"}
          {start}
        </button>
      ) : (
        <span className="flex h-(--control-h-sm) items-center font-mono text-foreground text-mono tabular-nums">
          {scene.measured ? "" : "~"}
          {start}
        </span>
      )}
      <span className="mt-1 justify-self-start rounded-full bg-secondary px-2 py-px text-2xs text-text-2 tabular-nums">
        {length}
      </span>
      <div className="flex min-w-0 flex-col gap-1.5 pt-0.5 @max-[480px]/scenes:col-span-6 @max-[480px]/scenes:col-start-1 @max-[480px]/scenes:row-start-2">
        <p className="flex flex-wrap items-center gap-x-2 text-small">
          {card.purpose ? (
            <span className="font-medium text-foreground capitalize">{card.purpose}</span>
          ) : (
            <span className="truncate font-mono text-mono text-foreground">{frame.cardId}</span>
          )}
          {card.tier ? <span className="text-muted-foreground">· {card.tier}</span> : null}
        </p>
        {segmentText ? (
          <p className="line-clamp-2 text-small text-text-2">“{segmentText}”</p>
        ) : null}
        {editing && canEdit ? (
          <SlotEditor
            frame={frame}
            storyboard={storyboard}
            itemId={itemId}
            baseVersionId={baseVersionId}
            currentVersionId={currentVersionId}
            onDone={onDone}
          />
        ) : slots.length > 0 ? (
          <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-small">
            {slots.map(([name, value]) => (
              <div key={name} className="contents">
                <dt className="font-mono text-mono text-muted-foreground">{name}</dt>
                <dd className="break-words text-foreground">{value || "—"}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-small text-muted-foreground">No slots</p>
        )}
        {frame.notes ? <p className="text-small text-text-2">{frame.notes}</p> : null}
      </div>
      <SceneMenu
        number={number}
        available={available}
        loop={loop}
        canEditSlots={canEditSlots}
        onPlay={onPlay}
        onPlayFrom={onPlayFrom}
        onCopyLink={onCopyLink}
        onDownloadClip={onDownloadClip}
        onEdit={onEdit}
      />
    </li>
  );
}

function SceneMenu({
  number,
  available,
  loop,
  canEditSlots,
  onPlay,
  onPlayFrom,
  onCopyLink,
  onDownloadClip,
  onEdit,
}: {
  number: number;
  available: boolean;
  loop: boolean;
  canEditSlots: boolean;
  onPlay: (options?: { loop?: boolean }) => void;
  onPlayFrom: () => void;
  onCopyLink: () => void;
  onDownloadClip: () => void;
  onEdit: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Actions for scene ${number}`}
          className="@max-[480px]/scenes:col-start-6 @max-[480px]/scenes:row-start-1"
        >
          <EllipsisIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {available ? (
          <>
            <DropdownMenuItem onSelect={() => onPlay({ loop: false })}>
              <PlayIcon aria-hidden="true" />
              Play scene
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onPlayFrom}>
              <ListVideoIcon aria-hidden="true" />
              Play from here
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onPlay({ loop: true })}>
              <RepeatIcon aria-hidden="true" />
              {loop ? "Loop scene" : "Loop this scene"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onSelect={onCopyLink}>
          <LinkIcon aria-hidden="true" />
          Copy link to scene
        </DropdownMenuItem>
        {available ? (
          <DropdownMenuItem onSelect={onDownloadClip}>
            <ScissorsIcon aria-hidden="true" />
            Download clip
          </DropdownMenuItem>
        ) : null}
        {canEditSlots ? (
          <DropdownMenuItem onSelect={onEdit}>
            <PencilIcon aria-hidden="true" />
            Edit slots
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Inline slot fields of one frame; saving writes the storyboard as a new version. */
function SlotEditor({
  frame,
  storyboard,
  itemId,
  baseVersionId,
  currentVersionId,
  onDone,
}: {
  frame: StoryboardFrame;
  storyboard: Storyboard;
  itemId: string;
  baseVersionId: string;
  currentVersionId: string;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const edit = useEditVersion(itemId);
  const [slots, setSlots] = useState(frame.slots);
  const [invalid, setInvalid] = useState<string | null>(null);
  const fieldId = useId();
  const conflict = edit.isError && isEditConflict(edit.error);
  const stale = !conflict && baseVersionId !== currentVersionId;
  const changed = Object.entries(slots).some(([name, value]) => frame.slots[name] !== value);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!changed || edit.isPending) return;
    const next: Storyboard = {
      ...storyboard,
      frames: storyboard.frames.map((entry) =>
        entry.id === frame.id ? { ...entry, slots } : entry,
      ),
    };
    const parsed = StoryboardSchema.safeParse(next);
    if (!parsed.success) {
      setInvalid(parsed.error.issues[0]?.message ?? "Check the slot text.");
      return;
    }
    setInvalid(null);
    edit.mutate(
      { baseVersionId, storyboard: parsed.data },
      {
        onSuccess: ({ version }) => {
          toast.success(`Saved as v${version.versionNo}`);
          onDone();
        },
      },
    );
  };

  return (
    <form onSubmit={submit} aria-label={`Slots of ${frame.id}`} className="flex flex-col gap-2">
      {conflict || stale ? (
        <EditConflictBanner
          kind={conflict ? "conflict" : "stale"}
          busy={edit.isPending}
          onReload={() => {
            void queryClient.invalidateQueries({
              queryKey: contentItemQueryOptions(itemId).queryKey,
            });
            onDone();
          }}
        />
      ) : null}
      {edit.isError && !conflict ? <EditError error={edit.error} /> : null}
      <div className="grid gap-2 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
        {Object.keys(frame.slots).map((name) => (
          <div key={name} className="contents">
            <label
              htmlFor={`${fieldId}-${name}`}
              className="font-mono text-mono text-muted-foreground"
            >
              {name}
            </label>
            <Input
              id={`${fieldId}-${name}`}
              value={slots[name] ?? ""}
              onChange={(event) => setSlots({ ...slots, [name]: event.target.value })}
              className="h-7"
            />
          </div>
        ))}
      </div>
      {invalid ? (
        <p role="alert" className="text-small text-destructive">
          {invalid}
        </p>
      ) : null}
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="sm" disabled={edit.isPending} onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!changed || edit.isPending}>
          <ButtonLabel labels={["Save as new version", "Saving…"]}>
            {edit.isPending ? "Saving…" : "Save as new version"}
          </ButtonLabel>
        </Button>
      </div>
    </form>
  );
}
