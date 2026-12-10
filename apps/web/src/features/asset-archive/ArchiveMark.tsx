import { cn } from "@loomcast/ui/lib/cn";
import { CloudIcon, CloudOffIcon } from "lucide-react";

export type ArchiveState = "archived" | "discarded";

/** What a list says about an item whose video moved to Google Drive or was discarded. */
export function archiveWords(state: ArchiveState): string {
  return state === "archived" ? "Video archived to Google Drive" : "Video discarded";
}

/**
 * The small chip on a preview's bottom-right corner for an archived or discarded video. It never
 * changes the card's size and is decorative: the card's accessible name carries the words.
 */
export function ArchiveMark({ state, small = false }: { state: ArchiveState; small?: boolean }) {
  const Icon = state === "archived" ? CloudIcon : CloudOffIcon;
  return (
    <span
      aria-hidden="true"
      data-slot="archive-mark"
      data-state={state}
      title={state === "archived" ? "Video is in Google Drive" : "Video was discarded"}
      className={cn(
        "absolute grid place-items-center rounded-xs bg-media/75 text-media-foreground",
        small ? "right-0.5 bottom-0.5 size-3" : "right-1 bottom-1 size-4",
      )}
    >
      <Icon className={small ? "size-2" : "size-2.5"} />
    </span>
  );
}
