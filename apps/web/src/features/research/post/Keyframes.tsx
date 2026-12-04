import type { PostIntelFrame, PostIntelShot, ResearchSprite } from "@loomcast/contracts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { SpriteFrame } from "@loomcast/ui/components/SpriteFrame";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { ImageOffIcon } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { formatAt } from "../posts/format";
import { frameRole } from "./words";

/** The strip: five cells a row on phones, ten from `lg`, so ten cells end level in two rows. */
export const KEYFRAME_STRIP_CLASS = "grid grid-cols-5 gap-2 lg:grid-cols-10";

/**
 * The kept frames of the post: one sprite, shown cell by cell with each frame's time and the role
 * of the shot it comes from. A cell opens larger. Without a sprite (the frames budget refused it)
 * the card says so; the cover still shows in lists.
 */
export function KeyframesCard({
  sprite,
  frames,
  shots,
  note,
}: {
  sprite: ResearchSprite | null;
  frames: readonly PostIntelFrame[];
  shots: readonly PostIntelShot[];
  note?: string;
}) {
  const [open, setOpen] = useState<PostIntelFrame | null>(null);
  const cells = [...frames].sort((a, b) => a.idx - b.idx);
  const label = (frame: PostIntelFrame) => `${formatAt(frame.tS)}, ${frameRole(frame, shots)}`;

  return (
    <SectionCard title="Keyframes" note={note}>
      {sprite && cells.length > 0 ? (
        <ul aria-label="Keyframes" className={KEYFRAME_STRIP_CLASS}>
          {cells.map((frame) => (
            <li key={frame.idx} className="flex min-w-0 flex-col gap-1">
              <button
                type="button"
                aria-label={`Enlarge the frame at ${label(frame)}`}
                className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setOpen(frame)}
              >
                <SpriteFrame sprite={sprite} cell={frame.idx}>
                  <span className="absolute bottom-1 left-1 rounded-sm bg-black/60 px-1 text-2xs text-white tnum">
                    {formatAt(frame.tS)}
                  </span>
                </SpriteFrame>
              </button>
              <span className="truncate text-2xs text-muted-foreground">
                {frameRole(frame, shots)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          size="compact"
          icon={ImageOffIcon}
          title="No keyframes kept"
          description={
            sprite === null && cells.length > 0
              ? "The workspace's frames budget was full when this post was extracted, so only its cover was kept."
              : "Keyframes are kept when a post is extracted."
          }
        />
      )}
      {sprite ? (
        <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>{open ? `Frame at ${formatAt(open.tS)}` : "Frame"}</DialogTitle>
              <DialogDescription>
                {open ? `${frameRole(open, shots)} · from the stored keyframes` : ""}
              </DialogDescription>
            </DialogHeader>
            {open ? (
              <SpriteFrame
                sprite={sprite}
                cell={open.idx}
                label={label(open)}
                className="mx-auto max-w-72"
              />
            ) : null}
          </DialogContent>
        </Dialog>
      ) : null}
    </SectionCard>
  );
}
