import { type PostFormat, STUDIO_LIMITS, type StudioArtifact } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { useItemLinkOptions } from "@/features/content-item/ItemLink";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { errorMessage } from "@/lib/api";
import { useSendToLibrary } from "./queries";

/** The post formats a video or an image can become; the first is the default. */
export function libraryFormats(artifact: Pick<StudioArtifact, "kind">): PostFormat[] {
  return artifact.kind === "video" ? ["reel", "video", "story"] : ["image", "carousel", "story"];
}

/** Whether an artifact can go to the Library: a video or an image with its file. */
export function canSendToLibrary(artifact: StudioArtifact): boolean {
  return (artifact.kind === "video" || artifact.kind === "image") && artifact.asset !== null;
}

/**
 * "Send to Library…" (spec 3f): a draft Library item from a video or image artifact, on the same
 * stored file, linked to the project; then its page opens. Nothing is scheduled: that stays on
 * the item page and the Calendar. With several `artifacts` and no `artifactId`, it asks which.
 */
export function SendToLibraryDialog({
  projectId,
  artifacts,
  artifactId,
  open,
  onOpenChange,
}: {
  projectId: string;
  /** The files it can send. */
  artifacts: readonly StudioArtifact[];
  /** The file to send; leave out to choose one. */
  artifactId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-120">
        {open ? (
          <SendForm
            projectId={projectId}
            artifacts={artifacts.filter(canSendToLibrary)}
            artifactId={artifactId}
            onSent={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SendForm({
  projectId,
  artifacts,
  artifactId,
  onSent,
}: {
  projectId: string;
  artifacts: StudioArtifact[];
  artifactId: string | undefined;
  onSent: () => void;
}) {
  const id = useId();
  const [chosen, setChosen] = useState(artifactId ?? artifacts[0]?.id ?? "");
  const artifact = artifacts.find((entry) => entry.id === chosen);
  const formats = artifact ? libraryFormats(artifact) : [];
  const [format, setFormat] = useState<PostFormat | "">("");
  const [title, setTitle] = useState<string | null>(null);
  const send = useSendToLibrary(projectId);
  const navigate = useNavigate();
  const itemLink = useItemLinkOptions();
  const pickedFormat = format && formats.includes(format) ? format : formats[0];
  const pickedTitle = (title ?? artifact?.title ?? "").trim();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!artifact || !pickedFormat || !pickedTitle || send.isPending) return;
    send.mutate(
      { artifactId: artifact.id, body: { format: pickedFormat, title: pickedTitle } },
      {
        onSuccess: (item) => {
          onSent();
          toast.success("Draft added to the Library", { description: "Nothing is scheduled." });
          void navigate(itemLink(item.id, { key: "project", id: projectId }));
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Send to Library</DialogTitle>
        <DialogDescription>
          Makes a draft Library item from this file and links it to the project. Nothing is
          scheduled; you schedule it from the item.
        </DialogDescription>
      </DialogHeader>

      {artifactId === undefined ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-file`}>File</Label>
          <Select
            value={chosen}
            onValueChange={(value) => {
              setChosen(value);
              setTitle(null);
            }}
          >
            <SelectTrigger id={`${id}-file`} className="w-full">
              <SelectValue placeholder="Choose a video or image" />
            </SelectTrigger>
            <SelectContent>
              {artifacts.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-format`}>Format</Label>
        <Select
          value={pickedFormat ?? ""}
          onValueChange={(value) => setFormat(value as PostFormat)}
        >
          <SelectTrigger id={`${id}-format`} className="w-full" disabled={!artifact}>
            <SelectValue placeholder="Choose a format" />
          </SelectTrigger>
          <SelectContent>
            {formats.map((option) => (
              <SelectItem key={option} value={option}>
                {formatLabel(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-title`}>Title</Label>
        <Input
          id={`${id}-title`}
          value={title ?? artifact?.title ?? ""}
          maxLength={STUDIO_LIMITS.artifactTitle}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>

      {send.isError ? (
        <p role="alert" className="text-small text-destructive">
          {errorMessage(send.error, "Couldn't send it to the Library. Try again.")}
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={send.isPending || !artifact || !pickedTitle}>
          <ButtonLabel labels={["Send to Library", "Sending…"]}>
            {send.isPending ? "Sending…" : "Send to Library"}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
