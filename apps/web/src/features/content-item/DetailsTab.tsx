import type { AssetDetail } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { formatDuration } from "@/features/library/format";
import { downloadAsset } from "@/features/player/download";
import { errorMessage } from "@/lib/api";
import { itemCards } from "./cards/registry";
import { formatBitRate, formatBytes, formatChannels, formatSampleRate } from "./media-format";
import { assetQueryOptions } from "./queries";
import type { ItemTabProps } from "./tab-props";

/**
 * The rendered file's technical details with a download, and under it the cards that used to sit
 * in the rail (the production steps a producer reported). The video itself plays on the stage.
 */
export function DetailsTab({ detail, version, decisions, viewingCurrent }: ItemTabProps) {
  const renderId = version.renderAssetId;
  const cards = itemCards("rail");

  return (
    <div className="@container/details flex flex-col">
      {renderId ? (
        <FileSection key={renderId} renderId={renderId} />
      ) : (
        <section
          aria-labelledby="details-file-heading"
          className="flex flex-col gap-2 px-(--card-pad) py-4"
        >
          <h2 id="details-file-heading" className="text-heading">
            File
          </h2>
          <p className="text-small text-muted-foreground">No file yet.</p>
          {decisions.can("render") && viewingCurrent ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              disabled={decisions.busy || decisions.hasActiveJob}
              onClick={() => decisions.start("render")}
            >
              Render the video
            </Button>
          ) : null}
        </section>
      )}
      {cards.map(({ id, component: Card }) => (
        // The rail cards keep their own markup; here they read as sections of this tab.
        <div
          key={id}
          className="border-divider border-t empty:hidden [&>section]:rounded-none [&>section]:bg-transparent [&>section]:shadow-none"
        >
          <Card detail={detail} />
        </div>
      ))}
    </div>
  );
}

function FileSection({ renderId }: { renderId: string }) {
  const queryClient = useQueryClient();
  const asset = useQuery(assetQueryOptions(renderId));
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setDownloading(true);
    await downloadAsset(queryClient, renderId, asset.data?.filename ?? "video.mp4");
    setDownloading(false);
  };

  return (
    <section
      aria-labelledby="details-file-heading"
      className="flex min-w-0 flex-col gap-3 px-(--card-pad) py-4"
    >
      <div className="flex items-center gap-2">
        <h2 id="details-file-heading" className="text-heading">
          File
        </h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={downloading}
          onClick={() => void download()}
        >
          <DownloadIcon aria-hidden="true" />
          {downloading ? "Preparing…" : "Download"}
        </Button>
      </div>
      {asset.isPending ? (
        <div aria-hidden="true" className="flex flex-col gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      ) : asset.isError ? (
        <p className="text-small text-destructive">
          {errorMessage(asset.error, "Couldn't load the file details.")}
        </p>
      ) : (
        <TechnicalDetails asset={asset.data} />
      )}
    </section>
  );
}

/** The file's facts, in two label-value columns once the card is 560px wide. */
function TechnicalDetails({ asset }: { asset: AssetDetail }) {
  const probe = asset.probe;
  const rows: [string, string][] = [
    ["File", asset.filename],
    ["Resolution", asset.width && asset.height ? `${asset.width} × ${asset.height}` : "Unknown"],
    ["Length", asset.durationMs !== null ? formatDuration(asset.durationMs) : "Unknown"],
    ["Frame rate", probe?.fps ? `${probe.fps} fps` : "Unknown"],
    ["Video", probe?.videoCodec ?? "Unknown"],
    [
      "Audio",
      probe?.audioCodec
        ? [
            probe.audioCodec,
            probe.sampleRate ? formatSampleRate(probe.sampleRate) : null,
            probe.channels ? formatChannels(probe.channels) : null,
          ]
            .filter(Boolean)
            .join(", ")
        : "None",
    ],
    ["Bit rate", probe?.bitRate ? formatBitRate(probe.bitRate) : "Unknown"],
    ["Size", formatBytes(asset.bytes)],
    ["SHA-256", `${asset.sha256.slice(0, 12)}…`],
  ];
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-small @min-[560px]/details:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd
            className={cn(
              "min-w-0 break-words text-foreground",
              (label === "SHA-256" || label === "File") && "font-mono text-mono",
            )}
            title={label === "SHA-256" ? asset.sha256 : undefined}
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
