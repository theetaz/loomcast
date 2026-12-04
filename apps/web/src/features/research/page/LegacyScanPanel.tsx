import type { CompetitorScan } from "@loomcast/contracts";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@loomcast/ui/components/sheet";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { FileTextIcon } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { formatCount } from "../format";
import { kbEntryPath } from "../links";
import { legacyScanQueryOptions } from "../queries";
import { HrefLink } from "../shell/HrefLink";

const SCAN_STATUS_LABELS: Record<CompetitorScan["status"], string> = {
  analyzing: "Analyzing",
  reporting: "Writing report",
  done: "Done",
  partial: "Partly done",
  failed: "Failed",
  cancelled: "Cancelled",
};

const ANALYSIS_LABELS = {
  none: "Not analyzed",
  queued: "Queued",
  running: "Analyzing",
  done: "Analyzed",
  failed: "Failed",
} as const;

/**
 * An old competitor scan (`?legacyScan=`), read-only beside the research page its competitor
 * became: when it ran, the videos it picked with their numbers and analyses, and its report.
 */
export function LegacyScanPanel({
  scanId,
  workspaceSlug,
  onClose,
}: {
  scanId: string;
  workspaceSlug: string;
  onClose: () => void;
}) {
  const scan = useQuery(legacyScanQueryOptions(scanId));
  const data = scan.data;
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="flex flex-col gap-4 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Earlier scan</SheetTitle>
          <SheetDescription>
            {data
              ? `${SCAN_STATUS_LABELS[data.status]} · ${formatDateTime(data.createdAt)} · read-only, from before Research`
              : "From before Research; read-only."}
          </SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1" viewportClassName="px-4 pb-4">
          <div className="flex flex-col gap-4">
            {data === undefined ? (
              scan.isError ? (
                <p role="alert" className="text-destructive text-sm">
                  {errorMessage(scan.error, "Couldn't load the scan.")}
                </p>
              ) : (
                <div aria-hidden="true" className="flex flex-col gap-2">
                  {Array.from({ length: 5 }, (_, index) => (
                    <Skeleton key={index} className="h-12 w-full" />
                  ))}
                </div>
              )
            ) : (
              <>
                {data.reportEntryId ? (
                  <HrefLink
                    href={kbEntryPath(workspaceSlug, data.reportEntryId)}
                    className="inline-flex items-center gap-2 font-medium text-foreground text-sm hover:underline"
                  >
                    <FileTextIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                    Open its report
                  </HrefLink>
                ) : (
                  <p className="text-muted-foreground text-sm">This scan wrote no report.</p>
                )}
                {data.videos.length === 0 ? (
                  <p className="text-muted-foreground text-sm">It picked no videos.</p>
                ) : (
                  <ol aria-label="Videos of the scan" className="flex flex-col gap-3">
                    {data.videos.map((video) => (
                      <li key={video.entryId} className="flex min-w-0 gap-3 text-sm">
                        <span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">
                          {video.rank}
                        </span>
                        <div className="flex min-w-0 flex-col">
                          <HrefLink
                            href={kbEntryPath(workspaceSlug, video.entryId)}
                            className="line-clamp-2 text-foreground hover:underline"
                          >
                            {video.caption?.trim() || video.url}
                          </HrefLink>
                          <span className="text-muted-foreground text-xs tabular-nums">
                            {[
                              video.metrics.views === null
                                ? null
                                : `${formatCount(video.metrics.views)} views`,
                              ANALYSIS_LABELS[video.analysisStatus],
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </>
            )}
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
