import { STUDIO_LIMITS, type StudioProject, StudioProjectTitleSchema } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { Input } from "@loomcast/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { ArchiveIcon, ArchiveRestoreIcon, EllipsisIcon, PencilIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { RelativeTime } from "@/components/RelativeTime";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { errorMessage } from "@/lib/api";
import { useArchiveProject, useUpdateProject } from "./queries";

/** The skill the meta line names: the recipe, else the current stage's skill. */
export function projectSkill(project: StudioProject): string | null {
  if (project.recipe) return project.recipe.name;
  return project.pipeline.find((stage) => stage.key === project.stage)?.skill?.name ?? null;
}

/**
 * A project's title (click to rename, Enter saves, Escape cancels), its status, Open in Chat and
 * a menu, over a meta line: the primary item's format, the skill, when it last changed.
 */
export function ProjectHeader({
  project,
  readOnly,
  canRestore,
  actions,
  menuItems,
}: {
  project: StudioProject;
  readOnly: boolean;
  /** An archived project can be restored unless its workspace is archived too. */
  canRestore: boolean;
  /** Buttons beside the status, such as Open in Chat. */
  actions?: ReactNode;
  /** Items added to the menu, such as Link a Library item. */
  menuItems?: ReactNode;
}) {
  const update = useUpdateProject(project.id);
  const archive = useArchiveProject(project.id);
  const [renaming, setRenaming] = useState(false);
  const skill = projectSkill(project);

  const runArchive = (action: "archive" | "restore") =>
    archive.mutate(action, {
      onError: (error) => toast.error(errorMessage(error)),
    });

  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {renaming ? (
          <TitleInput
            title={project.title}
            onCancel={() => setRenaming(false)}
            onSave={(title) => {
              setRenaming(false);
              if (title !== project.title) {
                update.mutate({ title }, { onError: (error) => toast.error(errorMessage(error)) });
              }
            }}
          />
        ) : (
          <h1 className="break-words text-display text-foreground">
            {readOnly ? (
              project.title
            ) : (
              <button
                type="button"
                title="Rename"
                onClick={() => setRenaming(true)}
                className="max-w-full rounded-sm text-left outline-none hover:underline hover:decoration-border focus-visible:ring-2 focus-visible:ring-ring"
              >
                {project.title}
              </button>
            )}
          </h1>
        )}
        <p className="flex flex-wrap items-center gap-x-1.5 text-base text-muted-foreground">
          {project.format ? (
            <>
              <span>{formatLabel(project.format)}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          {skill ? (
            <>
              <span className="font-mono text-sm">{skill}</span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          <span>
            updated <RelativeTime value={project.updatedAt} format="relative" />
          </span>
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {project.status === "archived" ? null : (
          <Select
            value={project.status}
            disabled={readOnly || update.isPending}
            onValueChange={(status) =>
              update.mutate(
                { status: status as "active" | "done" },
                { onError: (error) => toast.error(errorMessage(error)) },
              )
            }
          >
            <SelectTrigger aria-label="Project status" className="w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="done">Done</SelectItem>
            </SelectContent>
          </Select>
        )}
        {actions}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label="Project actions">
              <EllipsisIcon aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            // Rename and Link open their own focus targets; focus stays where they put it.
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <DropdownMenuItem disabled={readOnly} onSelect={() => setRenaming(true)}>
              <PencilIcon aria-hidden="true" />
              Rename
            </DropdownMenuItem>
            {menuItems}
            <DropdownMenuSeparator />
            {project.status === "archived" ? (
              <DropdownMenuItem disabled={!canRestore} onSelect={() => runArchive("restore")}>
                <ArchiveRestoreIcon aria-hidden="true" />
                Restore
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem disabled={readOnly} onSelect={() => runArchive("archive")}>
                <ArchiveIcon aria-hidden="true" />
                Archive
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

function TitleInput({
  title,
  onSave,
  onCancel,
}: {
  title: string;
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(title);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const save = () => {
    if (done.current) return;
    done.current = true;
    const parsed = StudioProjectTitleSchema.safeParse(value);
    if (parsed.success) onSave(parsed.data);
    else onCancel();
  };
  return (
    <>
      <h1 className="sr-only">{title}</h1>
      <Input
        ref={ref}
        aria-label="Project title"
        value={value}
        maxLength={STUDIO_LIMITS.title}
        className="h-auto py-0 text-display md:text-display"
        onChange={(event) => setValue(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            done.current = true;
            onCancel();
          }
        }}
      />
    </>
  );
}
