import type { AssetDetail, ContentItem, UserRole } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Progress } from "@loomcast/ui/components/progress";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CloudDownloadIcon,
  CloudIcon,
  CloudOffIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FilmIcon,
  Loader2Icon,
  Trash2Icon,
} from "lucide-react";
import { type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { toast } from "sonner";
import { useAssetUrl } from "@/features/content-item/asset-url";
import { formatBytes } from "@/features/content-item/media-format";
import { downloadAsset } from "@/features/player/download";
import type { ReelPlayerHandle } from "@/features/player/ReelPlayer";
import { driveStatusQueryOptions } from "@/features/storage-archive/queries";
import { errorMessage, isApiError } from "@/lib/api";
import { DiscardMediaDialog } from "./DiscardMediaDialog";
import { RESTORE_POLL_MS, restoring, useRestoreAsset } from "./queries";

/** The unavailable line, by reason. */
export function unavailableLine(asset: AssetDetail): string | null {
  const archive = asset.archive;
  if (!archive || archive.available) return null;
  switch (archive.unavailableReason) {
    case "other_environment":
      return `This video was archived from ${archive.origin}. Open Loomcast there to download or restore it.`;
    case "connection_error":
      return "Google Drive needs reconnecting before this video can be downloaded or restored.";
    default:
      return "Google Drive isn't connected, so this video can't be downloaded or restored right now.";
  }
}

/** The discarded sentence, from whether the Drive copy stayed. */
export function discardedSentence(asset: AssetDetail): string {
  if (asset.archive === null)
    return "The video was deleted from the server. It was never published.";
  return asset.archive.driveDeletedAt !== null
    ? "The video was deleted, including the copy in Google Drive."
    : "The video is no longer in Loomcast. A copy is still in Google Drive.";
}

const RESTORE_ERRORS: Readonly<Record<string, string>> = {
  sha256_mismatch: "The file from Drive didn't match the original, so it was not restored.",
  drive_file_missing: "The file is no longer in Google Drive.",
  drive_unavailable: "Google Drive didn't respond. Try again in a minute.",
};

function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

function formatFull(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short" }).format(
    new Date(iso),
  );
}

/** A player handle that does nothing, so callers of the stage player don't crash. */
const IDLE_PLAYER: ReelPlayerHandle = {
  play() {},
  pause() {},
  toggle() {},
  seek() {},
  playRange() {},
  clearRange() {},
  currentMs: () => 0,
  isPlaying: () => false,
  subscribe: () => () => {},
  focus() {},
};

/**
 * The stage of an item whose video moved to Google Drive (or was discarded): its thumbnail with
 * an "In Google Drive" badge, when it was archived, and Download, Restore and Discard. It keeps
 * the player's box, so the tabs beside it end level and nothing moves when a restore brings the
 * player back.
 */
export function ArchivedStage({
  item,
  asset,
  columns,
  role,
  playerRef,
}: {
  item: ContentItem;
  asset: AssetDetail;
  columns: number;
  role: UserRole;
  playerRef?: Ref<ReelPlayerHandle>;
}) {
  useImperativeHandle(playerRef, () => IDLE_PLAYER, []);
  const queryClient = useQueryClient();
  const sectionRef = useRef<HTMLElement>(null);
  const statusId = useId();
  const owner = role === "owner";
  const beside = columns > 1;
  const archive = asset.archive;
  const discarded = asset.status === "discarded";
  const thumbnail = useAssetUrl(archive?.thumbnailAssetId ?? null);
  const drive = useQuery({ ...driveStatusQueryOptions(), enabled: owner });
  const restore = useRestoreAsset();
  const [downloading, setDownloading] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const busy = restoring(asset);
  const failed = archive?.restore?.state === "failed" ? archive.restore.error : null;
  const unavailable = unavailableLine(asset);
  const fileGone = failed?.code === "drive_file_missing";

  // A restore in progress is read again every few seconds, besides the live events.
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(
      () => void queryClient.invalidateQueries({ queryKey: ["assets", "detail", asset.id] }),
      RESTORE_POLL_MS,
    );
    return () => clearInterval(timer);
  }, [busy, asset.id, queryClient]);

  const startDownload = async () => {
    setDownloading(true);
    await downloadAsset(queryClient, asset.id, asset.filename);
    setTimeout(() => setDownloading(false), 1_500);
  };

  const startRestore = () =>
    restore.mutate(asset.id, {
      onError: (error) => {
        if (isApiError(error, 409) && error.code === "restore_in_progress") {
          void queryClient.invalidateQueries({ queryKey: ["assets", "detail", asset.id] });
          return;
        }
        if (isApiError(error, 409) && error.code === "archive_unavailable") {
          void queryClient.invalidateQueries({ queryKey: ["assets", "detail", asset.id] });
          toast.error("This video isn't available here", {
            description: unavailableLine(asset) ?? errorMessage(error),
          });
          return;
        }
        toast.error("Couldn't start the restore", { description: errorMessage(error) });
      },
    });

  const bytesDone = archive?.restore?.bytesDone ?? null;
  const badge = discarded ? (
    <>
      <CloudOffIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      Discarded
    </>
  ) : busy ? (
    <>
      <Loader2Icon
        aria-hidden="true"
        className="size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none"
      />
      Restoring…
    </>
  ) : (
    <>
      <CloudIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      In Google Drive
    </>
  );

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label="Video"
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl bg-card p-(--card-pad) shadow-card outline-none",
        beside && "sticky top-[calc(var(--topbar-h)+var(--grid-gap))] h-(--stage-h)",
      )}
    >
      <div
        className={cn(
          "relative overflow-hidden rounded-lg bg-media",
          beside ? "min-h-0 flex-1" : "aspect-reel max-h-[70svh] w-full",
        )}
      >
        {archive?.thumbnailAssetId && thumbnail.data ? (
          <img
            src={thumbnail.data.url}
            alt={`Thumbnail of ${item.title}`}
            className={cn(
              "absolute inset-0 size-full object-contain",
              discarded && "opacity-60 grayscale",
            )}
          />
        ) : archive?.thumbnailAssetId && thumbnail.isPending ? (
          <Skeleton className="absolute inset-0 rounded-none" />
        ) : (
          <span className="absolute inset-0 grid place-items-center bg-muted">
            <FilmIcon aria-hidden="true" className="size-8 text-muted-foreground" />
          </span>
        )}
        <span className="absolute top-2 left-2 inline-flex h-6 items-center gap-1.5 rounded-full bg-background/85 px-2 font-medium text-foreground text-xs">
          {badge}
        </span>
      </div>

      {busy ? (
        <div
          role="status"
          aria-live="polite"
          className="flex h-10 flex-col justify-center gap-1.5 text-sm text-text-2 tnum"
        >
          <span>
            {archive?.restore?.state === "queued"
              ? "Waiting to start…"
              : bytesDone !== null
                ? `Restoring from Google Drive… ${formatBytes(bytesDone)} of ${formatBytes(asset.bytes)}`
                : "Restoring from Google Drive…"}
          </span>
          <Progress
            aria-label="Restore progress"
            value={
              bytesDone !== null && asset.bytes > 0 ? (bytesDone / asset.bytes) * 100 : undefined
            }
          />
        </div>
      ) : failed ? (
        <p className="flex items-center gap-2 text-sm text-text-2">
          <StatusDot tone="red" />
          <span className="min-w-0">
            Couldn't restore the video. {RESTORE_ERRORS[failed.code] ?? failed.message}
          </span>
        </p>
      ) : (
        <p
          className="truncate text-sm text-text-2 tnum"
          title={
            archive
              ? formatFull(
                  discarded ? (archive.discardedAt ?? archive.archivedAt) : archive.archivedAt,
                )
              : undefined
          }
        >
          {discarded
            ? archive?.discardedAt
              ? `Discarded ${formatDay(archive.discardedAt)} · was ${formatBytes(asset.bytes)}`
              : `Discarded · was ${formatBytes(asset.bytes)}`
            : archive
              ? `Archived ${formatDay(archive.archivedAt)} · ${formatBytes(archive.bytes)}`
              : formatBytes(asset.bytes)}
        </p>
      )}

      {discarded ? (
        <p className="flex min-h-(--control-h) flex-wrap items-center gap-2 text-sm text-text-2">
          {discardedSentence(asset)}
          {owner && archive?.driveFileId && archive.available && archive.driveDeletedAt === null ? (
            <a
              href={`https://drive.google.com/file/d/${archive.driveFileId}/view`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open the file in Google Drive (opens in a new tab)"
              className="inline-flex items-center gap-1 text-foreground underline underline-offset-2"
            >
              Open in Drive
              <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
            </a>
          ) : null}
        </p>
      ) : (
        <>
          <div className="flex min-h-(--control-h) flex-wrap gap-2">
            <Button
              variant="outline"
              className="flex-1"
              aria-disabled={!archive?.available || undefined}
              aria-describedby={unavailable ? statusId : undefined}
              disabled={!archive?.available || downloading}
              onClick={() => void startDownload()}
            >
              <DownloadIcon aria-hidden="true" />
              <ButtonLabel labels={["Download", "Starting…"]}>
                {downloading ? "Starting…" : "Download"}
              </ButtonLabel>
            </Button>
            {!fileGone ? (
              <Button
                variant="outline"
                className="flex-1"
                title="Put the video back on the server, for example to repost it"
                aria-describedby={unavailable ? statusId : undefined}
                disabled={!archive?.available || busy || restore.isPending}
                onClick={startRestore}
              >
                <CloudDownloadIcon aria-hidden="true" />
                <ButtonLabel labels={["Restore", "Restoring…", "Try again"]}>
                  {busy || restore.isPending ? "Restoring…" : failed ? "Try again" : "Restore"}
                </ButtonLabel>
              </Button>
            ) : null}
            {owner ? (
              <Button
                variant="ghost"
                className="ml-auto text-destructive max-[320px]:w-full"
                disabled={busy}
                onClick={() => setDiscardOpen(true)}
              >
                <Trash2Icon aria-hidden="true" />
                Discard
              </Button>
            ) : null}
          </div>
          {unavailable ? (
            <p id={statusId} className="flex min-h-[1lh] items-center gap-2 text-sm text-text-2">
              <StatusDot tone="amber" />
              <span className="min-w-0">
                {unavailable}
                {owner ? (
                  <>
                    {" "}
                    <Link
                      to="/settings/storage"
                      className="text-foreground underline underline-offset-2"
                    >
                      Storage settings
                    </Link>
                  </>
                ) : null}
              </span>
            </p>
          ) : (
            <p className="min-h-[1lh] text-muted-foreground text-xs">
              {busy
                ? "You can leave this page. The restore keeps going."
                : "The video plays again after you restore it."}
            </p>
          )}
        </>
      )}

      {owner && archive ? (
        <DiscardMediaDialog
          open={discardOpen}
          onOpenChange={setDiscardOpen}
          files={[asset]}
          itemTitle={item.title}
          rootFolderPath={drive.data?.connection?.rootFolderPath ?? null}
          driveReachable={archive.available}
          onDiscarded={() => sectionRef.current?.focus()}
        />
      ) : null}
    </section>
  );
}
