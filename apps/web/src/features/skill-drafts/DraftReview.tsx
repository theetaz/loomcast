import {
  SKILL_MANIFEST_PATH,
  type SkillDraft,
  type SkillFile,
  utf8ByteLength,
} from "@loomcast/contracts";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { Input } from "@loomcast/ui/components/input";
import { Label } from "@loomcast/ui/components/label";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import {
  FilePlusIcon,
  MoreHorizontalIcon,
  PencilIcon,
  RefreshCwIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Markdown } from "@/features/conversation/Markdown";
import { saveShortcutLabel } from "@/features/kb/editing";
import { useSaveShortcut } from "@/features/kb/use-save-shortcut";
import { isMarkdownPath, sortSkillFiles } from "@/features/skills/queries";
import { errorMessage, isApiError } from "@/lib/api";
import { ChecksCard, DeclaresCard, LearnedFromCard } from "./DraftSide";
import {
  addFile,
  changedPaths,
  deleteFile,
  editFile,
  filePathProblem,
  isDirty,
  isRequiredSkillFile,
  renameFile,
} from "./editing";
import { fileCount, formatBytes } from "./format";
import { ManifestFormEditor } from "./ManifestForm";
import { useFetchLatestDraft, useUpdateSkillDraft } from "./queries";

/**
 * The review grid's classes. At `xl` three columns (Files, the editor, the side cards) that end
 * level: every card stretches to the row, and the side's last card takes the rest. Between `md`
 * and `xl` the side cards move under the editor as one row of three; under `md` everything stacks
 * and Files becomes a select above the editor.
 */
export const DRAFT_GRID_CLASSES = {
  grid: "grid items-stretch gap-(--grid-gap) md:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,1fr)_20rem]",
  files: "hidden h-full md:flex",
  picker: "flex items-center gap-2 md:hidden",
  editor: "h-full min-h-[32rem]",
  side: "grid items-stretch gap-(--grid-gap) md:col-span-2 md:grid-cols-3 xl:col-span-1 xl:grid-cols-1 xl:grid-rows-[auto_auto_minmax(0,1fr)]",
  sideCard: "h-full",
} as const;

type Conflict = "conflict" | "stale" | null;

/** How `skill.json` opens: as a form, or as its text. */
type ManifestView = "form" | "raw";

/**
 * A draft's files, edited in place: the file list, the open file's editor, and beside them the
 * server's checks, what it learned from and what it declares. Saves are explicit (⌘S) and carry
 * the version they were read at; a newer version offers reload or overwrite. `readOnly` for a
 * published or discarded draft.
 */
export function DraftReview({
  draft,
  readOnly,
  onDirtyChange,
}: {
  draft: SkillDraft;
  readOnly: boolean;
  /** Told whether there are unsaved edits, so the page can hold back publishing. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [saved, setSaved] = useState(() => ({ files: draft.files, at: draft.updatedAt }));
  const [files, setFiles] = useState<SkillFile[]>(() => sortSkillFiles(draft.files));
  const [openPath, setOpenPath] = useState<string>(
    () => sortSkillFiles(draft.files)[0]?.path ?? "",
  );
  const [conflict, setConflict] = useState<Conflict>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pathDialog, setPathDialog] = useState<
    { mode: "add" } | { mode: "rename"; from: string } | null
  >(null);
  const [goToLine, setGoToLine] = useState<{ path: string; line: number; at: number } | null>(null);
  const [manifestView, setManifestView] = useState<ManifestView>("form");
  const update = useUpdateSkillDraft(draft.id);
  const fetchLatest = useFetchLatestDraft();
  const dirty = isDirty(files, saved.files);
  const changed = changedPaths(files, saved.files);
  const open = files.find((file) => file.path === openPath) ?? files[0] ?? null;

  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  // A newer version arrived (an author run, another tab, or this page's own save): take it
  // unless it would throw away edits.
  useEffect(() => {
    if (draft.updatedAt === saved.at) return;
    if (!isDirty(files, draft.files)) {
      setSaved({ files: draft.files, at: draft.updatedAt });
      setConflict(null);
    } else if (!dirty) {
      setSaved({ files: draft.files, at: draft.updatedAt });
      setFiles(sortSkillFiles(draft.files));
      setConflict(null);
    } else {
      setConflict((current) => current ?? "stale");
    }
  }, [draft.updatedAt, draft.files, saved.at, files, dirty]);

  const adopt = (next: SkillDraft) => {
    setSaved({ files: next.files, at: next.updatedAt });
    setFiles(sortSkillFiles(next.files));
    setConflict(null);
    setSaveError(null);
  };

  const save = (expectedUpdatedAt = saved.at) => {
    if (readOnly || update.isPending) return;
    setSaveError(null);
    update.mutate(
      { expectedUpdatedAt, files },
      {
        onSuccess: (next) => {
          setSaved({ files: next.files, at: next.updatedAt });
          setConflict(null);
        },
        onError: (error) => {
          if (isApiError(error, 409) && error.code === "conflict") setConflict("conflict");
          else setSaveError(errorMessage(error, "Couldn't save the draft. Try again."));
        },
      },
    );
  };

  useSaveShortcut(() => {
    if (dirty) save();
  }, !readOnly);

  const reload = async () => {
    try {
      adopt(await fetchLatest(draft.id));
    } catch (error) {
      setSaveError(errorMessage(error, "Couldn't reload the draft. Try again."));
    }
  };
  const overwrite = async () => {
    try {
      const latest = await fetchLatest(draft.id);
      save(latest.updatedAt);
    } catch (error) {
      setSaveError(errorMessage(error, "Couldn't save the draft. Try again."));
    }
  };

  const openLine = (path: string, line: number) => {
    if (!files.some((file) => file.path === path)) return;
    setOpenPath(path);
    setGoToLine({ path, line, at: Date.now() });
  };

  const bytes = files.reduce((total, file) => total + utf8ByteLength(file.content), 0);

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      {conflict ? (
        <ConflictBanner
          kind={conflict}
          busy={update.isPending}
          onReload={() => void reload()}
          onOverwrite={() => void overwrite()}
        />
      ) : null}
      {saveError ? (
        <p
          role="alert"
          className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
        >
          {saveError}
        </p>
      ) : null}
      <div data-draft-grid="" className={DRAFT_GRID_CLASSES.grid}>
        <section
          aria-labelledby={`${draft.id}-files`}
          className={cn(
            DRAFT_GRID_CLASSES.files,
            "min-w-0 flex-col rounded-xl bg-card pt-(--card-pad) shadow-card",
          )}
        >
          <div className="flex min-h-(--control-h-sm) items-center gap-2 px-(--card-pad)">
            <h2 id={`${draft.id}-files`} className="text-heading text-foreground">
              Files
            </h2>
            <span className="ml-auto text-muted-foreground text-xs tabular-nums">
              {files.length} · {formatBytes(bytes)}
            </span>
          </div>
          <ScrollArea className="mt-2 min-h-0 flex-1">
            <ul aria-label="Files" className="py-1">
              {files.map((file) => (
                <li key={file.path}>
                  <button
                    type="button"
                    aria-current={file.path === open?.path ? "true" : undefined}
                    onClick={() => setOpenPath(file.path)}
                    className="flex w-full min-w-0 items-center gap-2 px-(--card-pad) py-1.5 text-left font-mono text-sm text-text-2 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:bg-muted aria-[current=true]:text-foreground"
                  >
                    <span className="min-w-0 flex-1 truncate">{file.path}</span>
                    {changed.has(file.path) ? (
                      <>
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-full bg-status-amber"
                        />
                        <span className="sr-only">, unsaved</span>
                      </>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          </ScrollArea>
          {readOnly ? null : (
            <div className="border-divider border-t px-(--card-pad) py-2.5">
              <Button size="sm" variant="outline" onClick={() => setPathDialog({ mode: "add" })}>
                <FilePlusIcon aria-hidden="true" />
                File
              </Button>
            </div>
          )}
        </section>

        <div className={DRAFT_GRID_CLASSES.picker}>
          <Select value={open?.path ?? ""} onValueChange={setOpenPath}>
            <SelectTrigger aria-label="Open file" className="min-w-0 flex-1 font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {files.map((file) => (
                <SelectItem key={file.path} value={file.path} className="font-mono">
                  {file.path}
                  {changed.has(file.path) ? " •" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {readOnly ? null : (
            <Button
              variant="outline"
              size="icon"
              aria-label="Add a file"
              onClick={() => setPathDialog({ mode: "add" })}
            >
              <FilePlusIcon aria-hidden="true" />
            </Button>
          )}
        </div>

        <FileEditor
          className={DRAFT_GRID_CLASSES.editor}
          file={open}
          readOnly={readOnly}
          dirty={dirty}
          saving={update.isPending}
          goToLine={goToLine}
          manifestView={manifestView}
          onManifestViewChange={setManifestView}
          samplePaths={files.map((file) => file.path).filter((path) => !isRequiredSkillFile(path))}
          onChange={(content) => {
            if (open) setFiles((current) => editFile(current, open.path, content));
          }}
          onSave={() => save()}
          onRename={(path) => setPathDialog({ mode: "rename", from: path })}
          onDelete={(path) => {
            const next = deleteFile(files, path);
            setFiles(next);
            setOpenPath(next[0]?.path ?? "");
          }}
        />

        <div className={DRAFT_GRID_CLASSES.side}>
          <ChecksCard
            draftId={draft.id}
            dirty={dirty}
            onOpenLine={openLine}
            className={DRAFT_GRID_CLASSES.sideCard}
          />
          <LearnedFromCard draft={draft} className={DRAFT_GRID_CLASSES.sideCard} />
          <DeclaresCard
            files={files}
            action={
              <button
                type="button"
                onClick={() => {
                  setOpenPath(SKILL_MANIFEST_PATH);
                  setManifestView("form");
                }}
                className="rounded-sm text-muted-foreground text-xs underline decoration-border underline-offset-2 outline-none hover:text-foreground hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {readOnly ? "View as form" : "Edit as form"}
              </button>
            }
            className={DRAFT_GRID_CLASSES.sideCard}
          />
        </div>
      </div>

      <FilePathDialog
        state={pathDialog}
        files={files}
        onClose={() => setPathDialog(null)}
        onSubmit={(path) => {
          if (pathDialog?.mode === "rename") {
            setFiles(renameFile(files, pathDialog.from, path));
          } else {
            setFiles(addFile(files, path));
          }
          setOpenPath(path);
          setPathDialog(null);
        }}
      />
      <p className="sr-only" aria-live="polite">
        {dirty ? `${fileCount(changed.size)} changed, not saved` : ""}
      </p>
    </div>
  );
}

/** The open file: a text editor, with Write and Preview for markdown. */
function FileEditor({
  file,
  readOnly,
  dirty,
  saving,
  goToLine,
  manifestView,
  onManifestViewChange,
  samplePaths,
  onChange,
  onSave,
  onRename,
  onDelete,
  className,
}: {
  file: SkillFile | null;
  readOnly: boolean;
  dirty: boolean;
  saving: boolean;
  goToLine: { path: string; line: number; at: number } | null;
  manifestView: ManifestView;
  onManifestViewChange: (view: ManifestView) => void;
  samplePaths: readonly string[];
  onChange: (content: string) => void;
  onSave: () => void;
  onRename: (path: string) => void;
  onDelete: (path: string) => void;
  className?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [view, setView] = useState<"write" | "preview">("write");
  const markdown = file !== null && isMarkdownPath(file.path);
  const manifest = file?.path === SKILL_MANIFEST_PATH;
  const shown = markdown ? view : manifest && manifestView === "form" ? "form" : "write";

  // "Show" on a check's line opens the file there, with the line selected.
  useEffect(() => {
    const area = textareaRef.current;
    if (!goToLine || file?.path !== goToLine.path) return;
    setView("write");
    if (file.path === SKILL_MANIFEST_PATH) onManifestViewChange("raw");
    if (!area) return;
    const lines = area.value.split("\n");
    const start = lines
      .slice(0, goToLine.line - 1)
      .reduce((total, line) => total + line.length + 1, 0);
    const end = start + (lines[goToLine.line - 1]?.length ?? 0);
    area.focus();
    area.setSelectionRange(start, end);
    const lineHeight = Number.parseFloat(getComputedStyle(area).lineHeight) || 20;
    area.scrollTop = Math.max(0, (goToLine.line - 3) * lineHeight);
  }, [goToLine, file?.path]);

  return (
    <section
      aria-label={file ? `Edit ${file.path}` : "Editor"}
      className={cn("flex min-w-0 flex-col rounded-xl bg-card shadow-card", className)}
    >
      <div className="flex min-h-(--control-h) flex-wrap items-center gap-2 border-divider border-b px-(--card-pad) py-2">
        <h2 className="min-w-0 flex-1 truncate font-mono text-foreground text-sm">
          {file?.path ?? "No file"}
        </h2>
        {markdown ? (
          <ToggleGroup
            type="single"
            size="sm"
            aria-label={`${file.path} view`}
            value={view}
            onValueChange={(value) => {
              if (value) setView(value as "write" | "preview");
            }}
          >
            <ToggleGroupItem value="write">Write</ToggleGroupItem>
            <ToggleGroupItem value="preview">Preview</ToggleGroupItem>
          </ToggleGroup>
        ) : manifest ? (
          <ToggleGroup
            type="single"
            size="sm"
            aria-label="skill.json view"
            value={manifestView}
            onValueChange={(value) => {
              if (value) onManifestViewChange(value as ManifestView);
            }}
          >
            <ToggleGroupItem value="form">Form</ToggleGroupItem>
            <ToggleGroupItem value="raw">Raw</ToggleGroupItem>
          </ToggleGroup>
        ) : null}
        {readOnly || file === null ? null : (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`More for ${file.path}`}>
                  <MoreHorizontalIcon aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={isRequiredSkillFile(file.path)}
                  onSelect={() => onRename(file.path)}
                >
                  <PencilIcon aria-hidden="true" />
                  Rename…
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  disabled={isRequiredSkillFile(file.path)}
                  onSelect={() => onDelete(file.path)}
                >
                  <Trash2Icon aria-hidden="true" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" disabled={!dirty || saving} onClick={onSave}>
              <ButtonLabel labels={["Save", "Saving…"]}>{saving ? "Saving…" : "Save"}</ButtonLabel>
              <kbd className="font-sans text-2xs opacity-70 max-sm:hidden">
                {saveShortcutLabel()}
              </kbd>
            </Button>
          </>
        )}
      </div>
      {file === null ? (
        <p className="p-(--card-pad) text-muted-foreground text-sm">No files yet.</p>
      ) : shown === "form" ? (
        <ManifestFormEditor
          content={file.content}
          samplePaths={samplePaths}
          readOnly={readOnly}
          onChange={onChange}
        />
      ) : shown === "preview" ? (
        <ScrollArea className="min-h-0 flex-1" viewportClassName="px-(--card-pad) py-3">
          {file.content.trim() ? (
            <Markdown text={file.content} className="max-w-prose" />
          ) : (
            <p className="text-muted-foreground text-sm">Nothing to preview yet.</p>
          )}
        </ScrollArea>
      ) : (
        <textarea
          ref={textareaRef}
          aria-label={file.path}
          value={file.content}
          readOnly={readOnly}
          spellCheck={markdown}
          onChange={(event) => onChange(event.target.value)}
          className="min-h-0 w-full flex-1 resize-none rounded-b-xl bg-transparent px-(--card-pad) py-3 font-mono text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      )}
    </section>
  );
}

/** Adds a file or renames one: a relative path inside the skill, unique ignoring case. */
function FilePathDialog({
  state,
  files,
  onClose,
  onSubmit,
}: {
  state: { mode: "add" } | { mode: "rename"; from: string } | null;
  files: readonly SkillFile[];
  onClose: () => void;
  onSubmit: (path: string) => void;
}) {
  return (
    <Dialog open={state !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md">
        {state ? (
          <FilePathForm
            key={state.mode === "rename" ? state.from : "add"}
            state={state}
            files={files}
            onSubmit={onSubmit}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function FilePathForm({
  state,
  files,
  onSubmit,
}: {
  state: { mode: "add" } | { mode: "rename"; from: string };
  files: readonly SkillFile[];
  onSubmit: (path: string) => void;
}) {
  const id = useId();
  const [path, setPath] = useState(state.mode === "rename" ? state.from : "templates/");
  const [touched, setTouched] = useState(false);
  const problem = filePathProblem(path.trim(), files, state.mode === "rename" ? state.from : null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (problem === null) onSubmit(path.trim());
  };
  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{state.mode === "rename" ? "Rename file" : "Add a file"}</DialogTitle>
        <DialogDescription>
          A text file inside the skill, such as templates/shot-plan.md. It is saved with the draft.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Path</Label>
        <Input
          id={id}
          value={path}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          aria-invalid={touched && problem ? true : undefined}
          aria-describedby={touched && problem ? `${id}-error` : undefined}
          onChange={(event) => {
            setPath(event.target.value);
            setTouched(true);
          }}
        />
        {touched && problem ? (
          <p id={`${id}-error`} className="text-small text-destructive">
            {problem}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit">{state.mode === "rename" ? "Rename" : "Add file"}</Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Shown when a save hit `409 conflict`, or when the draft changed (an author run, another tab)
 * while there were edits. Reload takes the stored version; Overwrite saves these files over it.
 */
function ConflictBanner({
  kind,
  busy,
  onReload,
  onOverwrite,
}: {
  kind: "conflict" | "stale";
  busy: boolean;
  onReload: () => void;
  onOverwrite: () => void;
}) {
  return (
    <div
      role={kind === "conflict" ? "alert" : "status"}
      className="flex flex-col gap-2.5 rounded-lg border border-warning/30 bg-warning/10 p-3 sm:flex-row sm:items-center"
    >
      <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1 text-body text-foreground">
        {kind === "conflict"
          ? "This draft changed since you opened it. Reload to see the latest files, or overwrite them with yours."
          : "This draft changed while you were editing. Reload to see it, or keep editing and overwrite it when you save."}
      </p>
      <div className="flex shrink-0 gap-1.5">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onReload}>
          <RefreshCwIcon aria-hidden="true" />
          Reload
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onOverwrite}>
          Overwrite
        </Button>
      </div>
    </div>
  );
}
