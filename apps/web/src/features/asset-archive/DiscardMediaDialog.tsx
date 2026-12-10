import type { AssetDetail } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Checkbox } from "@loomcast/ui/components/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { Input } from "@loomcast/ui/components/input";
import { Label } from "@loomcast/ui/components/label";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { type FormEvent, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { formatBytes } from "@/features/content-item/media-format";
import { errorMessage, isApiError } from "@/lib/api";
import { useDiscardAsset, useDiscardItemMedia } from "./queries";

/** Whether the typed word confirms: `DELETE` in any case, trimmed, or the item's exact title. */
export function confirmsDelete(typed: string, title: string | null): boolean {
  const trimmed = typed.trim();
  return trimmed.toUpperCase() === "DELETE" || (title !== null && typed === title);
}

/** A long file name cut in the middle, so its start and extension both show. */
export function middleTruncate(name: string, max = 40): string {
  if (name.length <= max) return name;
  const keep = Math.floor((max - 1) / 2);
  return `${name.slice(0, keep)}…${name.slice(name.length - keep)}`;
}

/**
 * Discards archived media: one video from the stage, or every archived file of an item from the
 * header menu. With the tick, the Drive files are deleted for good after the owner types DELETE.
 */
export function DiscardMediaDialog({
  open,
  onOpenChange,
  files,
  itemId,
  itemTitle,
  rootFolderPath,
  driveReachable,
  onDiscarded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The archived files it discards. */
  files: readonly Pick<AssetDetail, "id" | "filename" | "bytes">[];
  /** Set for the item-level action, which discards every archived file of the item. */
  itemId?: string;
  itemTitle: string | null;
  rootFolderPath: string | null;
  /** Drive is connected here, so its files can be deleted. */
  driveReachable: boolean;
  onDiscarded?: () => void;
}) {
  const id = useId();
  const one = useDiscardAsset();
  const all = useDiscardItemMedia();
  const pending = one.isPending || all.isPending;
  const error = one.error ?? all.error;
  const [fromDrive, setFromDrive] = useState(false);
  const [typed, setTyped] = useState("");
  const confirmRef = useRef<HTMLInputElement>(null);
  const many = files.length > 1;
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  const confirmed = !fromDrive || confirmsDelete(typed, itemTitle);

  const reset = () => {
    setFromDrive(false);
    setTyped("");
    one.reset();
    all.reset();
  };

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (pending || !confirmed) return;
    const done = () => {
      onOpenChange(false);
      reset();
      toast.success("Video discarded", {
        description: fromDrive
          ? "The copy in Google Drive was deleted too."
          : "The copy in Google Drive stays.",
      });
      onDiscarded?.();
    };
    const first = files[0];
    if (itemId !== undefined && many) {
      all.mutate({ itemId, deleteFromDrive: fromDrive }, { onSuccess: done });
    } else if (first) {
      one.mutate({ assetId: first.id, deleteFromDrive: fromDrive }, { onSuccess: done });
    }
  };

  const refusal = error
    ? isApiError(error, 409) && error.code === "archive_unavailable"
      ? "Google Drive isn't connected on this environment, so the files there can't be deleted. Uncheck the box to discard them from Loomcast only."
      : isApiError(error, 409) && error.code === "outside_root"
        ? "A file is outside this environment's Drive folder, so Loomcast won't delete it. Uncheck the box to discard from Loomcast only."
        : errorMessage(error, "Couldn't discard the media. Try again.")
    : null;

  const confirmLabel = fromDrive ? "Discard and delete from Drive" : "Discard";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && pending) return;
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>
              {many ? `Discard ${files.length} archived files?` : "Discard this video?"}
            </DialogTitle>
            <DialogDescription>
              Loomcast stops offering these files for download and restore. The item, its posts, its
              numbers and its thumbnail stay. This can't be undone in Loomcast.
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-32">
            <ul className="flex flex-col gap-1 text-sm">
              {files.map((file) => (
                <li key={file.id} className="flex justify-between gap-3">
                  <span className="truncate font-mono text-mono" title={file.filename}>
                    {middleTruncate(file.filename)}
                  </span>
                  <span className="shrink-0 text-text-2 tnum">{formatBytes(file.bytes)}</span>
                </li>
              ))}
              {many ? (
                <li className="flex justify-between gap-3 font-medium">
                  <span>Total</span>
                  <span className="tnum">{formatBytes(total)}</span>
                </li>
              ) : null}
            </ul>
          </ScrollArea>
          <div className="flex items-start gap-2.5">
            <Checkbox
              id={`${id}-drive`}
              checked={fromDrive}
              disabled={!driveReachable}
              aria-describedby={`${id}-drive-hint`}
              onCheckedChange={(checked) => {
                const on = checked === true;
                setFromDrive(on);
                if (on) queueMicrotask(() => confirmRef.current?.focus());
                else setTyped("");
              }}
            />
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-drive`}>Also delete permanently from Google Drive</Label>
              <p id={`${id}-drive-hint`} className="text-sm text-text-2">
                {!driveReachable
                  ? "Google Drive isn't connected here, so the files there can't be deleted."
                  : fromDrive
                    ? "The files are deleted from Drive for good. They don't go to Drive's trash."
                    : `The files stay in your Drive, in ${rootFolderPath ?? "the archive folder"}.`}
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-confirm`} className={cn(!fromDrive && "text-muted-foreground")}>
              Type DELETE to confirm
            </Label>
            <Input
              id={`${id}-confirm`}
              ref={confirmRef}
              value={typed}
              disabled={!fromDrive}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
          {refusal ? (
            <p
              role="alert"
              className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
            >
              {refusal}
            </p>
          ) : null}
          <DialogFooter className="max-sm:flex-col-reverse">
            <DialogClose asChild>
              <Button type="button" variant="outline" autoFocus disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="destructive" disabled={pending || !confirmed}>
              <ButtonLabel labels={["Discard", "Discard and delete from Drive", "Discarding…"]}>
                {pending ? "Discarding…" : confirmLabel}
              </ButtonLabel>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
