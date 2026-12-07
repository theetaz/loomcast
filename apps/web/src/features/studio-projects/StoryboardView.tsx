import {
  parseStudioStoryboard,
  type StudioArtifact,
  type StudioStoryboardBeat,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { ImageOffIcon, Maximize2Icon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useAssetUrl } from "@/features/content-item/asset-url";
import { formatClock, formatLength, formatSeconds } from "@/features/content-item/timing";
import { errorMessage } from "@/lib/api";
import { artifactQueryOptions, projectQueryOptions } from "./queries";

/** A storyboard as the app reads it: the parsed JSON with its length and frame shape filled in. */
export type ParsedStoryboard = NonNullable<ReturnType<typeof parseStudioStoryboard>>;

const beatNumber = (index: number) => String(index + 1).padStart(2, "0");
const ms = (seconds: number) => Math.round(seconds * 1000);

/** The DOM id of a beat's card, so the timeline can bring it into view. */
const beatAnchor = (scope: string, beat: StudioStoryboardBeat) => `${scope}-beat-${beat.id}`;

/**
 * The beats on one line, each as wide as it is long. A click brings the beat's card into view.
 */
export function StoryboardTimeline({
  storyboard,
  scope,
}: {
  storyboard: ParsedStoryboard;
  scope: string;
}) {
  const total = Math.max(storyboard.totalSeconds, 0.001);
  return (
    <div className="flex flex-col gap-1">
      <ol aria-label="Beats on the timeline" className="flex min-w-0 gap-0.5">
        {storyboard.beats.map((beat, index) => (
          <TimelineBeat
            key={beat.id}
            gap={Math.max(0, beat.t0 - (storyboard.beats[index - 1]?.t1 ?? 0)) / total}
            grow={Math.max(0.001, beat.t1 - beat.t0) / total}
          >
            <button
              type="button"
              aria-label={`Beat ${index + 1}, ${formatClock(ms(beat.t0))} to ${formatClock(ms(beat.t1))}`}
              title={`${beatNumber(index)} · ${formatClock(ms(beat.t0))}–${formatClock(ms(beat.t1))}${beat.caption ? ` · ${beat.caption}` : ""}`}
              onClick={() =>
                document
                  .getElementById(beatAnchor(scope, beat))
                  ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })
              }
              className="h-7 w-full rounded-sm bg-muted text-2xs text-muted-foreground tabular-nums outline-none ring-1 ring-border ring-inset transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden="true" className="hidden @min-[1.5rem]:inline">
                {index + 1}
              </span>
            </button>
          </TimelineBeat>
        ))}
      </ol>
      <div
        aria-hidden="true"
        className="flex justify-between text-2xs text-muted-foreground tabular-nums"
      >
        <span>0:00.0</span>
        <span>{formatClock(ms(storyboard.totalSeconds))}</span>
      </div>
    </div>
  );
}

/** A beat's place on the timeline, after an empty stretch when it starts after the last ends. */
function TimelineBeat({ gap, grow, children }: { gap: number; grow: number; children: ReactNode }) {
  return (
    <>
      {gap > 0 ? <li aria-hidden="true" className="basis-0" style={{ flexGrow: gap }} /> : null}
      <li className="@container min-w-1.5 basis-0" style={{ flexGrow: grow }}>
        {children}
      </li>
    </>
  );
}

/** One still of a beat, loaded by artifact id like the viewer loads an image artifact. */
function BeatStill({
  artifact,
  label,
  ratio,
  empty = false,
}: {
  artifact: StudioArtifact | undefined;
  label: string;
  ratio: number;
  /** The beat names no still: an empty frame keeps the row's height. */
  empty?: boolean;
}) {
  const image = artifact?.kind === "image" ? artifact : undefined;
  const url = useAssetUrl(image?.asset?.id);
  return (
    <figure className="m-0 flex w-[calc(50%-0.25rem)] min-w-0 flex-none flex-col gap-1">
      <div
        className="relative w-full overflow-hidden rounded-md bg-muted"
        style={{ aspectRatio: ratio }}
      >
        {url.data ? (
          <img
            src={url.data.url}
            alt={`${label}: ${image?.title ?? ""}`}
            className="size-full object-cover"
          />
        ) : image ? (
          <Skeleton className="size-full" />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-1 text-2xs text-muted-foreground">
            <ImageOffIcon aria-hidden="true" className="size-4" />
            {empty ? null : artifact ? "Not an image" : "Not found"}
          </div>
        )}
      </div>
      <figcaption className="text-2xs text-muted-foreground">{label}</figcaption>
    </figure>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-2xs text-muted-foreground uppercase tracking-wide">{label}</dt>
      <dd className="m-0 text-small text-text-2">{children}</dd>
    </div>
  );
}

function BeatCard({
  beat,
  index,
  ratio,
  artifacts,
  scope,
}: {
  beat: StudioStoryboardBeat;
  index: number;
  ratio: number;
  artifacts: ReadonlyMap<string, StudioArtifact>;
  scope: string;
}) {
  const stills = [
    beat.refImageArtifactId
      ? { key: "ref", id: beat.refImageArtifactId, label: "Reference" }
      : null,
    beat.sketchImageArtifactId
      ? { key: "sketch", id: beat.sketchImageArtifactId, label: "Our sketch" }
      : null,
  ].filter((still) => still !== null);
  const fields: [string, string][] = [
    ["Shot", beat.shot],
    ["Camera", beat.camera],
    ["Environment", beat.environment],
    ["Effects", beat.fx],
  ];
  return (
    <li
      id={beatAnchor(scope, beat)}
      aria-label={`Beat ${index + 1}`}
      className="flex h-full min-w-0 scroll-m-4 flex-col gap-3 rounded-lg bg-card p-3 ring-1 ring-border"
    >
      <div className="flex items-baseline gap-2 tabular-nums">
        <span className="font-medium font-mono text-body text-foreground">{beatNumber(index)}</span>
        <span className="text-small text-text-2">
          {formatClock(ms(beat.t0))}–{formatClock(ms(beat.t1))}
        </span>
        <span className="ml-auto text-2xs text-muted-foreground">
          {formatLength(ms(beat.t1 - beat.t0))}
        </span>
      </div>
      {/* Every card keeps the same picture row, so the cards of a row line up. */}
      <div className="mx-auto flex w-full max-w-80 justify-center gap-2">
        {stills.length === 0 ? (
          <BeatStill artifact={undefined} label="No still yet" ratio={ratio} empty />
        ) : (
          stills.map((still) => (
            <BeatStill
              key={still.key}
              artifact={artifacts.get(still.id)}
              label={still.label}
              ratio={ratio}
            />
          ))
        )}
      </div>
      {beat.vo ? (
        <blockquote className="m-0 border-status-blue/60 border-l-2 pl-2 text-body text-foreground">
          {beat.vo}
        </blockquote>
      ) : null}
      {beat.caption ? (
        <p className="m-0 self-start rounded-md bg-secondary px-2 py-1 font-medium text-small text-foreground">
          <span className="sr-only">On screen: </span>
          {beat.caption}
        </p>
      ) : null}
      <dl className="m-0 grid gap-2">
        {fields
          .filter(([, value]) => value.trim() !== "")
          .map(([label, value]) => (
            <Field key={label} label={label}>
              {value}
            </Field>
          ))}
        {beat.notes ? <Field label="Notes">{beat.notes}</Field> : null}
      </dl>
    </li>
  );
}

/**
 * A storyboard: its timeline, then a card per beat with the reference frame and our sketch side
 * by side, the time range, the voiceover line, the on-screen text, the shot, camera, place and
 * effects. The grid follows its container's width: one column on a phone, up to four when wide.
 * Cards of a row stretch to the tallest, so rows end level.
 */
export function StoryboardView({
  storyboard,
  projectId,
}: {
  storyboard: ParsedStoryboard;
  projectId: string;
}) {
  const scope = useId().replaceAll(":", "");
  const project = useQuery(projectQueryOptions(projectId));
  const artifacts = new Map(project.data?.artifacts.map((artifact) => [artifact.id, artifact]));
  return (
    <div className="@container flex flex-col gap-3">
      <StoryboardTimeline storyboard={storyboard} scope={scope} />
      <ol
        aria-label="Beats"
        className="m-0 grid list-none grid-cols-1 items-stretch gap-3 p-0 @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4"
      >
        {storyboard.beats.map((beat, index) => (
          <BeatCard
            key={beat.id}
            beat={beat}
            index={index}
            ratio={storyboard.ratio}
            artifacts={artifacts}
            scope={scope}
          />
        ))}
      </ol>
    </div>
  );
}

/** The storyboard's facts in a line: beats, length and shape. */
export function storyboardFacts(storyboard: ParsedStoryboard): string {
  const beats = `${storyboard.beats.length} beat${storyboard.beats.length === 1 ? "" : "s"}`;
  return `${beats} · ${formatSeconds(ms(storyboard.totalSeconds))} · ${storyboard.aspect}`;
}

/** A storyboard artifact large: nearly the whole window, scrolling inside. */
export function StoryboardDialog({
  artifact,
  storyboard,
  open,
  onOpenChange,
}: {
  artifact: StudioArtifact;
  storyboard: ParsedStoryboard;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[94svh] flex-col gap-3 sm:max-w-[min(96vw,112rem)]">
        <DialogHeader>
          <DialogTitle>{storyboard.title || artifact.title}</DialogTitle>
          <DialogDescription className="tabular-nums">
            {storyboardFacts(storyboard)}
          </DialogDescription>
        </DialogHeader>
        <ScrollArea className="min-h-0 flex-1" viewportClassName="max-h-[80svh] pr-3">
          <StoryboardView storyboard={storyboard} projectId={artifact.studioProjectId} />
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A storyboard artifact where an artifact is viewed: its facts, an "Open storyboard" button for the
 * large view, and the storyboard itself. Text that is not a storyboard falls back to `fallback`
 * (the JSON tree).
 */
export function StoryboardArtifact({
  artifact,
  text,
  fallback,
}: {
  artifact: StudioArtifact;
  text: string;
  fallback: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const storyboard = parseStudioStoryboard(text);
  if (storyboard === null) return fallback;
  return (
    <section aria-label="Storyboard" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="m-0 mr-auto min-w-0 text-small text-muted-foreground tabular-nums">
          {storyboard.title ? (
            <span className="font-medium text-foreground">{storyboard.title} · </span>
          ) : null}
          {storyboardFacts(storyboard)}
        </p>
        <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
          <Maximize2Icon aria-hidden="true" />
          Open storyboard
        </Button>
      </div>
      <StoryboardView storyboard={storyboard} projectId={artifact.studioProjectId} />
      <StoryboardDialog
        artifact={artifact}
        storyboard={storyboard}
        open={open}
        onOpenChange={setOpen}
      />
    </section>
  );
}

/**
 * Opens a storyboard artifact straight in the large view, loading its text first: the review
 * card's way in. Text that is not a storyboard says so.
 */
export function StoryboardLauncher({
  artifact,
  open,
  onOpenChange,
}: {
  artifact: StudioArtifact;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const query = useQuery({ ...artifactQueryOptions(artifact.id), enabled: open });
  const storyboard = query.data?.text ? parseStudioStoryboard(query.data.text) : null;
  if (storyboard !== null) {
    return (
      <StoryboardDialog
        artifact={artifact}
        storyboard={storyboard}
        open={open}
        onOpenChange={onOpenChange}
      />
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle>{artifact.title}</DialogTitle>
        <DialogDescription
          className={cn(query.isError && "text-destructive")}
          role={query.isError ? "alert" : undefined}
        >
          {query.isPending
            ? "Loading the storyboard…"
            : query.isError
              ? errorMessage(query.error, "Couldn't load the storyboard.")
              : "This storyboard isn't in a shape the app can draw. Open it from Outputs to read its JSON."}
        </DialogDescription>
      </DialogContent>
    </Dialog>
  );
}
