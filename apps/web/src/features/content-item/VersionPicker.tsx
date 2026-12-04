import type { ContentVersionSummary, Review } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@loomcast/ui/components/popover";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { VersionTimeline } from "./VersionTimeline";

/**
 * The version on show at the tab bar's end ("v2 · Current"), opening the version timeline.
 * Picking a version or Compare closes it.
 */
export function VersionPicker({
  versions,
  currentVersionId,
  viewedVersionId,
  reviews,
  onView,
  onCompare,
}: {
  versions: readonly ContentVersionSummary[];
  currentVersionId: string;
  viewedVersionId: string;
  reviews: readonly Review[];
  onView: (versionId: string) => void;
  onCompare: (versionId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const viewed = versions.find((version) => version.id === viewedVersionId);
  const current = viewedVersionId === currentVersionId;
  const number = viewed?.versionNo;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={
            number !== undefined
              ? `Versions, showing version ${number} of ${versions.length}`
              : "Versions"
          }
          className="shrink-0 tabular-nums"
        >
          {number !== undefined ? `v${number}` : "Versions"}
          <span className="text-muted-foreground">· {current ? "Current" : "Earlier"}</span>
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-90 max-w-[calc(100vw-2rem)] p-0">
        <VersionTimeline
          versions={versions}
          currentVersionId={currentVersionId}
          viewedVersionId={viewedVersionId}
          reviews={reviews}
          onView={(id) => {
            setOpen(false);
            onView(id);
          }}
          onCompare={(id) => {
            setOpen(false);
            onCompare(id);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
