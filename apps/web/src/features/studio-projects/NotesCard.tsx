import {
  STUDIO_LIMITS,
  type StudioArtifact,
  type StudioNote,
  type StudioProjectDetail,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { Input } from "@loomcast/ui/components/input";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { cn } from "@loomcast/ui/lib/cn";
import { useQueryClient } from "@tanstack/react-query";
import {
  BotIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FileIcon,
  LibraryBigIcon,
  NotebookPenIcon,
  PlusIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { RelativeTime } from "@/components/RelativeTime";
import { Markdown } from "@/features/conversation/Markdown";
import { MarkdownField } from "@/features/kb/MarkdownField";
import { useSaveShortcut } from "@/features/kb/use-save-shortcut";
import { errorMessage } from "@/lib/api";
import { ArtifactViewer, DownloadArtifact } from "./ArtifactViewer";
import { formatBytes } from "./format";
import {
  storeArtifact,
  useCreateNote,
  useDeleteArtifact,
  useDeleteNote,
  useUpdateNote,
} from "./queries";
import { canSendToLibrary, SendToLibraryDialog } from "./SendToLibraryDialog";
import { useProjectSelection } from "./selection";
import {
  PROJECT_FILE_ACCEPT,
  type StudioUploadProgress,
  uploadProgressText,
  uploadProjectFile,
} from "./upload";

const KIND_LABELS: Record<StudioArtifact["kind"], string> = {
  document: "Document",
  data: "Data",
  image: "Image",
  audio: "Audio",
  video: "Video",
  file: "File",
};

/** A note's name: its title, else its first line. */
export function noteTitle(note: Pick<StudioNote, "title" | "bodyMd">): string {
  if (note.title) return note.title;
  const line = note.bodyMd.split("\n").find((entry) => entry.trim() !== "");
  return line ? line.replace(/^[#>*\-\s]+/, "").slice(0, 80) : "Untitled note";
}

/**
 * The project's notes and uploaded files. Notes are markdown edited in place and saved when the
 * editor loses focus or on ⌘S; files are any file a project can hold, up to 500 MB. `addNoteRef`
 * lets the page's `n` shortcut add a note.
 */
export function NotesCard({
  detail,
  readOnly,
  addNoteRef,
}: {
  detail: StudioProjectDetail;
  readOnly: boolean;
  addNoteRef?: RefObject<(() => void) | null>;
}) {
  const { project } = detail;
  const queryClient = useQueryClient();
  const createNote = useCreateNote(project.id);
  const fileRef = useRef<HTMLInputElement>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [upload, setUpload] = useState<StudioUploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<{ file: File; message: string } | null>(null);
  // Files added outside a run; script versions live in the Script card.
  const files = detail.artifacts
    .filter((artifact) => artifact.runId === null && !artifact.role.startsWith("script."))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const notes = [...detail.notes].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt),
  );

  const addNote = () => {
    if (readOnly || createNote.isPending) return;
    createNote.mutate(
      { title: null, bodyMd: "" },
      {
        onSuccess: (note) => setOpenId(note.id),
        onError: (error) => toast.error(errorMessage(error, "Couldn't add a note.")),
      },
    );
  };
  useEffect(() => {
    if (!addNoteRef) return;
    addNoteRef.current = addNote;
    return () => {
      addNoteRef.current = null;
    };
  });

  const uploadFile = async (file: File) => {
    setUploadError(null);
    try {
      setUpload({ stage: "checksum", share: 0 });
      const artifact = await uploadProjectFile(file, project.id, { onProgress: setUpload });
      storeArtifact(queryClient, artifact);
    } catch (error) {
      setUploadError({ file, message: errorMessage(error, "Try again.") });
    } finally {
      setUpload(null);
    }
  };

  return (
    <SectionCard
      title="Notes & files"
      flush
      action={
        readOnly ? null : (
          <>
            <Button size="sm" variant="outline" onClick={addNote} disabled={createNote.isPending}>
              <PlusIcon aria-hidden="true" />
              Note
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={upload !== null}
              onClick={() => fileRef.current?.click()}
            >
              <UploadIcon aria-hidden="true" />
              Upload
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept={PROJECT_FILE_ACCEPT}
              aria-label="Upload a file to the project"
              className="sr-only"
              tabIndex={-1}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void uploadFile(file);
              }}
            />
          </>
        )
      }
    >
      {upload || uploadError ? (
        <div
          role={uploadError ? "alert" : "status"}
          className={cn(
            "flex min-h-8 items-center gap-2 px-(--card-pad) pb-2 text-small tabular-nums",
            uploadError ? "text-destructive" : "text-muted-foreground",
          )}
        >
          <span className="flex-1">
            {uploadError
              ? `Upload failed. ${uploadError.message}`
              : upload
                ? uploadProgressText(upload)
                : null}
          </span>
          {uploadError ? (
            <Button size="xs" variant="outline" onClick={() => void uploadFile(uploadError.file)}>
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}

      {notes.length === 0 && files.length === 0 ? (
        <p className="px-(--card-pad) pb-(--card-pad) text-muted-foreground text-sm">
          {readOnly
            ? "No notes or files."
            : "Keep what you learn here: notes in markdown, and reference files. Press n for a note."}
        </p>
      ) : (
        <ul aria-label="Notes and files" className="flex flex-col">
          {notes.map((note) => (
            <NoteRow
              key={note.id}
              note={note}
              projectId={project.id}
              open={openId === note.id}
              onOpenChange={(open) => setOpenId(open ? note.id : null)}
              readOnly={readOnly}
            />
          ))}
          {files.map((file) => (
            <FileRow
              key={file.id}
              artifact={file}
              projectId={project.id}
              open={openId === file.id}
              onOpenChange={(open) => setOpenId(open ? file.id : null)}
              readOnly={readOnly}
            />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function Byline({ label, agent, at }: { label: string; agent: boolean; at: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      {agent ? <BotIcon aria-label="Agent" className="size-3" /> : null}
      {label} · <RelativeTime value={at} />
    </span>
  );
}

function NoteRow({
  note,
  projectId,
  open,
  onOpenChange,
  readOnly,
}: {
  note: StudioNote;
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  readOnly: boolean;
}) {
  const selection = useProjectSelection();
  const title = noteTitle(note);
  return (
    <li
      aria-label={`Note: ${title}`}
      data-note-id={note.id}
      className="flex flex-col gap-2 border-divider border-b px-(--card-pad) py-2.5 last:border-b-0"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          onOpenChange(!open);
          selection.setTarget({ type: "note", id: note.id });
        }}
        className="flex min-w-0 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <NotebookPenIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium text-body">{title}</span>
        <span className="shrink-0 text-small text-muted-foreground">
          <Byline
            label={note.author.label}
            agent={note.author.kind !== "user"}
            at={note.updatedAt}
          />
        </span>
      </button>
      {open ? (
        <NoteEditor key={note.id} note={note} projectId={projectId} readOnly={readOnly} />
      ) : null}
    </li>
  );
}

type SaveState = "idle" | "saving" | "saved" | "failed";

/** A note's title and body, saved when focus leaves the editor or on ⌘S. */
function NoteEditor({
  note,
  projectId,
  readOnly,
}: {
  note: StudioNote;
  projectId: string;
  readOnly: boolean;
}) {
  const id = useId();
  const update = useUpdateNote();
  const remove = useDeleteNote(projectId);
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(note.title ?? "");
  const [body, setBody] = useState(note.bodyMd);
  const [state, setState] = useState<SaveState>("idle");
  const saved = useRef({ title: note.title ?? "", body: note.bodyMd });

  useEffect(() => {
    if (!readOnly && note.bodyMd === "" && !note.title) titleRef.current?.focus();
  }, [readOnly, note.bodyMd, note.title]);

  const save = () => {
    if (readOnly) return;
    const next = { title: title.trim(), body };
    if (next.title === saved.current.title && next.body === saved.current.body) return;
    setState("saving");
    update.mutate(
      { id: note.id, body: { title: next.title || null, bodyMd: next.body } },
      {
        onSuccess: () => {
          saved.current = next;
          setState("saved");
        },
        onError: () => setState("failed"),
      },
    );
  };
  useSaveShortcut(save, !readOnly);

  if (readOnly) {
    return <ReadOnlyNote text={note.bodyMd} />;
  }

  return (
    <form
      noValidate
      aria-label={`Edit ${noteTitle(note)}`}
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) save();
      }}
    >
      <label htmlFor={`${id}-title`} className="sr-only">
        Note title
      </label>
      <Input
        ref={titleRef}
        id={`${id}-title`}
        value={title}
        placeholder="Title"
        maxLength={STUDIO_LIMITS.noteTitle}
        onChange={(event) => {
          setTitle(event.target.value);
          setState("idle");
        }}
      />
      <MarkdownField
        id={`${id}-body`}
        label="Note"
        value={body}
        onChange={(value) => {
          setBody(value);
          setState("idle");
        }}
        placeholder="What you found, what to try, what to keep."
      />
      <div className="flex min-h-7 items-center gap-2 text-small">
        <span
          role={state === "failed" ? "alert" : "status"}
          className={state === "failed" ? "text-destructive" : "text-muted-foreground"}
        >
          {state === "saving"
            ? "Saving…"
            : state === "saved"
              ? "Saved"
              : state === "failed"
                ? `Not saved. ${errorMessage(update.error)}`
                : "Saves when you leave the note, or with ⌘S."}
        </span>
        {state === "failed" ? (
          <Button type="button" size="xs" variant="outline" onClick={save}>
            Retry
          </Button>
        ) : null}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="ml-auto"
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(note.id, { onError: (error) => toast.error(errorMessage(error)) })
          }
        >
          <Trash2Icon aria-hidden="true" />
          <ButtonLabel labels={["Delete note", "Deleting…"]}>
            {remove.isPending ? "Deleting…" : "Delete note"}
          </ButtonLabel>
        </Button>
      </div>
    </form>
  );
}

function ReadOnlyNote({ text }: { text: string }) {
  return text.trim() ? (
    <Markdown text={text} className="pl-7" />
  ) : (
    <p className="pl-7 text-muted-foreground text-sm">Empty note.</p>
  );
}

function FileRow({
  artifact,
  projectId,
  open,
  onOpenChange,
  readOnly,
}: {
  artifact: StudioArtifact;
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  readOnly: boolean;
}) {
  const selection = useProjectSelection();
  const remove = useDeleteArtifact(projectId);
  const [sending, setSending] = useState(false);
  return (
    <li
      aria-label={`File: ${artifact.title}`}
      className="flex flex-col gap-2 border-divider border-b px-(--card-pad) py-2.5 last:border-b-0"
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            onOpenChange(!open);
            selection.setTarget({ type: "artifact", id: artifact.id });
          }}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
          <FileIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-medium text-body">{artifact.title}</span>
          <span className="shrink-0 text-small text-muted-foreground tabular-nums">
            {KIND_LABELS[artifact.kind]}
            {artifact.asset ? ` · ${formatBytes(artifact.asset.bytes)}` : ""} ·{" "}
            <Byline
              label={artifact.createdBy.label}
              agent={artifact.createdBy.kind !== "user"}
              at={artifact.createdAt}
            />
          </span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" aria-label={`More for ${artifact.title}`}>
              <EllipsisIcon aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!readOnly && canSendToLibrary(artifact) ? (
              <DropdownMenuItem onSelect={() => setSending(true)}>
                <LibraryBigIcon aria-hidden="true" />
                Send to Library…
              </DropdownMenuItem>
            ) : null}
            {readOnly ? null : (
              <DropdownMenuItem
                variant="destructive"
                onSelect={() =>
                  remove.mutate(artifact.id, {
                    onError: (error) => toast.error(errorMessage(error)),
                  })
                }
              >
                <Trash2Icon aria-hidden="true" />
                Delete
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <SendToLibraryDialog
        projectId={projectId}
        artifacts={[artifact]}
        artifactId={artifact.id}
        open={sending}
        onOpenChange={setSending}
      />
      {open ? (
        <div className="flex flex-col gap-2 pl-7">
          <ArtifactViewer artifact={artifact} />
          <div className="flex justify-end">
            <DownloadArtifact artifact={artifact} variant="outline" />
          </div>
        </div>
      ) : null}
    </li>
  );
}
