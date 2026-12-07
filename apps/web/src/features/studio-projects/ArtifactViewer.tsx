import { isStoryboardArtifact, type StudioArtifact } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { CopyIcon, DownloadIcon, FileIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useAssetUrl, useMediaSource } from "@/features/content-item/asset-url";
import { Markdown } from "@/features/conversation/Markdown";
import { ReelPlayer } from "@/features/player/ReelPlayer";
import { errorMessage } from "@/lib/api";
import { formatBytes } from "./format";
import { artifactQueryOptions } from "./queries";
import { StoryboardArtifact } from "./StoryboardView";

/** The viewer's least height, so the card doesn't jump while an artifact loads. */
const VIEWER_MIN = "min-h-64";

/**
 * One artifact, drawn by its kind: markdown (third-party text stays text), a JSON tree (a
 * storyboard as its beats), an image with a full-size view, an audio bar, the reel player, or a
 * file to download. `images` are the run's images, which the full-size view steps through with
 * the arrow keys.
 */
export function ArtifactViewer({
  artifact,
  images = [],
}: {
  artifact: StudioArtifact;
  images?: readonly StudioArtifact[];
}) {
  if (artifact.hasText) return <TextArtifact artifact={artifact} />;
  const asset = artifact.asset;
  if (!asset) {
    return <p className="text-muted-foreground text-sm">This output has no file.</p>;
  }
  switch (artifact.kind) {
    case "image":
      return <ImageArtifact artifact={artifact} images={images} />;
    case "audio":
      return <AudioArtifact artifact={artifact} />;
    case "video":
      return (
        <div className="mx-auto w-full max-w-72">
          <ReelPlayer assetId={asset.id} title={artifact.title} controls="compact" />
        </div>
      );
    default:
      return <FileArtifact artifact={artifact} />;
  }
}

function TextArtifact({ artifact }: { artifact: StudioArtifact }) {
  const query = useQuery(artifactQueryOptions(artifact.id));
  if (query.isPending) {
    return (
      <div aria-hidden="true" className={`flex flex-col gap-2 ${VIEWER_MIN}`}>
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {errorMessage(query.error, "Couldn't load this output.")}
      </p>
    );
  }
  const text = query.data.text ?? "";
  if (artifact.kind === "data") {
    // A storyboard draws as one; anything that does not parse stays a JSON tree.
    return isStoryboardArtifact(artifact) ? (
      <StoryboardArtifact artifact={artifact} text={text} fallback={<DataArtifact text={text} />} />
    ) : (
      <DataArtifact text={text} />
    );
  }
  return (
    <ScrollArea viewportClassName="max-h-[32rem]" className={VIEWER_MIN}>
      <Markdown text={text} />
    </ScrollArea>
  );
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function DataArtifact({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const parsed = parseJson(text);
  return (
    <div className={`flex flex-col gap-2 ${VIEWER_MIN}`}>
      <div className="flex justify-end">
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => setCopied(true));
          }}
        >
          <CopyIcon aria-hidden="true" />
          <ButtonLabel labels={["Copy", "Copied"]}>{copied ? "Copied" : "Copy"}</ButtonLabel>
        </Button>
      </div>
      <ScrollArea orientation="both" viewportClassName="max-h-[32rem]">
        <section aria-label="Data" className="font-mono text-2xs text-text-2">
          {parsed.ok ? <JsonNode value={parsed.value} label={null} depth={0} /> : <pre>{text}</pre>}
        </section>
      </ScrollArea>
    </div>
  );
}

function JsonNode({
  value,
  label,
  depth,
}: {
  value: unknown;
  label: string | null;
  depth: number;
}): ReactNode {
  const key = label === null ? null : <span className="text-foreground">{label}: </span>;
  if (value !== null && typeof value === "object") {
    const entries = Array.isArray(value)
      ? value.map((entry, index) => [String(index), entry] as const)
      : Object.entries(value);
    const summary = Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`;
    return (
      <details open={depth < 2} className="pl-3">
        <summary className="-ml-3 cursor-pointer select-none">
          {key}
          <span className="text-muted-foreground">{summary}</span>
        </summary>
        {entries.map(([name, entry]) => (
          <JsonNode key={name} value={entry} label={name} depth={depth + 1} />
        ))}
      </details>
    );
  }
  return (
    <div className="pl-3">
      {key}
      <span className={typeof value === "string" ? "text-status-green" : "text-status-blue"}>
        {JSON.stringify(value)}
      </span>
    </div>
  );
}

function ImageArtifact({
  artifact,
  images,
}: {
  artifact: StudioArtifact;
  images: readonly StudioArtifact[];
}) {
  const url = useAssetUrl(artifact.asset?.id);
  const [fullId, setFullId] = useState<string | null>(null);
  const asset = artifact.asset;
  const ratio = asset?.width && asset.height ? `${asset.width} / ${asset.height}` : "16 / 9";
  return (
    <div className={`flex justify-center ${VIEWER_MIN}`}>
      <button
        type="button"
        aria-label={`${artifact.title}, open full size`}
        onClick={() => setFullId(artifact.id)}
        className="max-h-[32rem] max-w-full overflow-hidden rounded-md bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
        // The box keeps the picture's shape before it loads.
        style={{ aspectRatio: ratio }}
      >
        {url.data ? (
          <img src={url.data.url} alt={artifact.title} className="size-full object-contain" />
        ) : null}
      </button>
      <FullSizeImage
        images={images.length > 0 ? images : [artifact]}
        openId={fullId}
        onOpenIdChange={setFullId}
      />
    </div>
  );
}

/** The run's images at full size; Left and Right step through them. */
function FullSizeImage({
  images,
  openId,
  onOpenIdChange,
}: {
  images: readonly StudioArtifact[];
  openId: string | null;
  onOpenIdChange: (id: string | null) => void;
}) {
  const index = images.findIndex((image) => image.id === openId);
  const image = images[index];
  const url = useAssetUrl(image?.asset?.id);
  return (
    <Dialog open={image !== undefined} onOpenChange={(open) => !open && onOpenIdChange(null)}>
      <DialogContent
        className="sm:max-w-4xl"
        onKeyDown={(event) => {
          const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
          if (step === 0) return;
          event.preventDefault();
          const next = images[Math.min(images.length - 1, Math.max(0, index + step))];
          if (next) onOpenIdChange(next.id);
        }}
      >
        <DialogTitle>{image?.title ?? "Image"}</DialogTitle>
        <DialogDescription className="tabular-nums">
          {images.length > 1
            ? `${index + 1} of ${images.length}. Left and Right step through the run's images.`
            : "Full size."}
        </DialogDescription>
        <div className="flex max-h-[75svh] justify-center">
          {url.data ? (
            <img
              src={url.data.url}
              alt={image?.title ?? ""}
              className="max-h-[75svh] object-contain"
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AudioArtifact({ artifact }: { artifact: StudioArtifact }) {
  const ref = useRef<HTMLAudioElement>(null);
  const url = useAssetUrl(artifact.asset?.id);
  useMediaSource(ref, url.data?.url);
  return (
    <div className="flex flex-col gap-2">
      {/* biome-ignore lint/a11y/useMediaCaption: a voice take or sound has no captions to give. */}
      <audio ref={ref} controls preload="metadata" aria-label={artifact.title} className="w-full" />
    </div>
  );
}

function FileArtifact({ artifact }: { artifact: StudioArtifact }) {
  const asset = artifact.asset;
  return (
    <div className="flex items-center gap-3 rounded-md bg-muted px-3 py-2">
      <FileIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-body">{asset?.filename ?? artifact.title}</p>
        {asset ? (
          <p className="text-small text-muted-foreground tabular-nums">
            {formatBytes(asset.bytes)}
          </p>
        ) : null}
      </div>
      <DownloadArtifact artifact={artifact} variant="outline" />
    </div>
  );
}

/**
 * Downloads an artifact: a stored file through a download link, a text artifact as a file of its
 * text. The sandbox of an embed can block it; it is a plain link either way.
 */
export function DownloadArtifact({
  artifact,
  variant = "ghost",
}: {
  artifact: StudioArtifact;
  variant?: "ghost" | "outline";
}) {
  const url = useAssetUrl(artifact.asset?.id, "attachment");
  const text = useQuery({ ...artifactQueryOptions(artifact.id), enabled: artifact.hasText });
  const href = artifact.asset
    ? url.data?.url
    : text.data?.text != null
      ? `data:${artifact.kind === "data" ? "application/json" : "text/markdown"};charset=utf-8,${encodeURIComponent(text.data.text)}`
      : undefined;
  const filename =
    artifact.asset?.filename ?? `${artifact.title}${artifact.kind === "data" ? ".json" : ".md"}`;
  if (href === undefined) {
    return (
      <Button size="xs" variant={variant} disabled aria-label={`Download ${artifact.title}`}>
        <DownloadIcon aria-hidden="true" />
        Download
      </Button>
    );
  }
  return (
    <Button asChild size="xs" variant={variant}>
      <a href={href} download={filename} aria-label={`Download ${artifact.title}`}>
        <DownloadIcon aria-hidden="true" />
        Download
      </a>
    </Button>
  );
}
