import {
  isStudioSourceUrl,
  type SkillRef,
  STUDIO_LIMITS,
  StudioProjectTitleSchema,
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
  DialogTrigger,
} from "@loomcast/ui/components/dialog";
import { Input } from "@loomcast/ui/components/input";
import { Label } from "@loomcast/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@loomcast/ui/components/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Textarea } from "@loomcast/ui/components/textarea";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { skillCatalogQueryOptions } from "@/features/skills/queries";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";
import { errorMessage } from "@/lib/api";
import { useCreateProject } from "./queries";
import {
  checkSourceFile,
  SOURCE_FILE_ACCEPT,
  type StudioUploadProgress,
  uploadProgressText,
  uploadSourceFile,
} from "./upload";

type StartFrom = "idea" | "link" | "file" | "skill";

const START_LABELS: Record<StartFrom, string> = {
  idea: "Just the idea",
  link: "A link",
  file: "A file",
  skill: "A skill",
};

/** The rule a source link follows, shown under the field. */
export const SOURCE_LINK_RULE =
  "Use a public https link to an Instagram, Facebook, Threads, TikTok, YouTube or X post.";

/**
 * Wraps a trigger button. A project needs a title; the base idea and what it starts from are
 * optional. A link or a file is added as the project's first source (no tool runs on its own); a
 * skill becomes its recipe. Create opens the project. `skill` opens the dialog with that skill
 * chosen, as the skills catalogue's "Use" does.
 */
export function NewProjectDialog({
  workspaceId,
  skill,
  open: openProp,
  onOpenChange: onOpenChangeProp,
  children,
}: {
  workspaceId: string;
  skill?: SkillRef;
  /** Controlled from outside, such as from the address; leave out to open from `children`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The trigger button. */
  children?: ReactNode;
}) {
  const [openState, setOpenState] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const open = openProp ?? openState;
  const setOpen = (next: boolean) => {
    if (next) setFormKey((key) => key + 1);
    setOpenState(next);
    onOpenChangeProp?.(next);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      <DialogContent className="sm:max-w-120">
        <NewProjectForm
          key={formKey}
          workspaceId={workspaceId}
          skill={skill}
          onCreated={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function NewProjectForm({
  workspaceId,
  skill: initialSkill,
  onCreated,
}: {
  workspaceId: string;
  skill: SkillRef | undefined;
  onCreated: () => void;
}) {
  const id = useId();
  const workspaceParam = useOptionalWorkspaceParam() ?? workspaceId;
  const navigate = useNavigate();
  const create = useCreateProject(workspaceId);
  const titleRef = useRef<HTMLInputElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [startFrom, setStartFrom] = useState<StartFrom>(initialSkill ? "skill" : "idea");
  const [link, setLink] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [skillName, setSkillName] = useState(initialSkill?.name ?? "");
  const [titleError, setTitleError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [upload, setUpload] = useState<StudioUploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<unknown>(null);

  const skills = useQuery({
    ...skillCatalogQueryOptions(workspaceId),
    enabled: startFrom === "skill",
  });
  const busy = create.isPending || upload !== null;

  const ids = {
    title: `${id}-title`,
    titleError: `${id}-title-error`,
    brief: `${id}-brief`,
    start: `${id}-start`,
    link: `${id}-link`,
    file: `${id}-file`,
    skill: `${id}-skill`,
    fieldNote: `${id}-field-note`,
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const parsedTitle = StudioProjectTitleSchema.safeParse(title);
    if (!parsedTitle.success) {
      setTitleError("Give the project a title.");
      titleRef.current?.focus();
      return;
    }
    setTitleError(null);
    setFieldError(null);
    setUploadError(null);
    const trimmedBrief = brief.trim();
    const base = {
      title: parsedTitle.data,
      ...(trimmedBrief ? { brief: trimmedBrief } : {}),
    };

    let source: { url: string } | { assetId: string; title: string } | undefined;
    if (startFrom === "link") {
      const url = link.trim();
      if (!isStudioSourceUrl(url)) {
        setFieldError(SOURCE_LINK_RULE);
        linkRef.current?.focus();
        return;
      }
      source = { url };
    } else if (startFrom === "file") {
      const problem = file ? checkSourceFile(file) : "Choose a video or audio file.";
      if (problem || !file) {
        setFieldError(problem);
        return;
      }
      try {
        setUpload({ stage: "checksum", share: 0 });
        const asset = await uploadSourceFile(file, workspaceId, { onProgress: setUpload });
        source = { assetId: asset.id, title: file.name.slice(0, STUDIO_LIMITS.sourceTitle) };
      } catch (error) {
        setUploadError(error);
        return;
      } finally {
        setUpload(null);
      }
    } else if (startFrom === "skill" && !skillName) {
      setFieldError("Choose a skill.");
      return;
    }

    create.mutate(
      {
        ...base,
        ...(source ? { source } : {}),
        ...(startFrom === "skill" && skillName
          ? {
              skill: {
                name: skillName,
                version: initialSkill?.name === skillName ? initialSkill.version : null,
              },
            }
          : {}),
      },
      {
        onSuccess: (project) => {
          onCreated();
          void navigate({
            to: "/w/$workspace/studio/projects/$projectId",
            params: { workspace: workspaceParam, projectId: project.id },
          });
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>New project</DialogTitle>
        <DialogDescription>
          One production: its sources, what the tools find, your notes and the pipeline.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <Label htmlFor={ids.title}>Title</Label>
        <Input
          ref={titleRef}
          id={ids.title}
          value={title}
          autoComplete="off"
          maxLength={STUDIO_LIMITS.title}
          placeholder="How a hole becomes a tunnel"
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? ids.titleError : undefined}
          onChange={(event) => {
            setTitle(event.target.value);
            if (titleError) setTitleError(null);
          }}
        />
        {titleError ? (
          <p id={ids.titleError} className="text-small text-destructive">
            {titleError}
          </p>
        ) : null}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={ids.brief}>
          Base idea <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Textarea
          id={ids.brief}
          value={brief}
          rows={3}
          maxLength={STUDIO_LIMITS.brief}
          placeholder="What the video is about and what it should feel like."
          onChange={(event) => setBrief(event.target.value)}
        />
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-medium text-control">Start from</legend>
        <RadioGroup
          value={startFrom}
          onValueChange={(value) => {
            setStartFrom(value as StartFrom);
            setFieldError(null);
            setUploadError(null);
          }}
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {(Object.keys(START_LABELS) as StartFrom[]).map((value) => (
            <Label
              key={value}
              htmlFor={`${ids.start}-${value}`}
              className="flex items-center gap-2 font-normal"
            >
              <RadioGroupItem id={`${ids.start}-${value}`} value={value} />
              {START_LABELS[value]}
            </Label>
          ))}
        </RadioGroup>

        {startFrom === "link" ? (
          <div className="grid gap-1.5">
            <Label htmlFor={ids.link}>Post link</Label>
            <Input
              ref={linkRef}
              id={ids.link}
              type="url"
              inputMode="url"
              value={link}
              autoComplete="off"
              placeholder="https://www.instagram.com/reel/…"
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={ids.fieldNote}
              onChange={(event) => {
                setLink(event.target.value);
                if (fieldError) setFieldError(null);
              }}
            />
          </div>
        ) : startFrom === "file" ? (
          <div className="grid gap-1.5">
            <Label htmlFor={ids.file}>Video or audio file</Label>
            <Input
              id={ids.file}
              type="file"
              accept={SOURCE_FILE_ACCEPT}
              aria-describedby={ids.fieldNote}
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setFieldError(null);
                setUploadError(null);
              }}
            />
          </div>
        ) : startFrom === "skill" ? (
          <div className="grid gap-1.5">
            <Label htmlFor={ids.skill}>Skill</Label>
            <Select
              value={skillName}
              onValueChange={(value) => {
                setSkillName(value);
                setFieldError(null);
              }}
            >
              <SelectTrigger id={ids.skill} aria-describedby={ids.fieldNote} className="w-full">
                <SelectValue
                  placeholder={skills.isPending ? "Loading skills…" : "Choose a skill"}
                />
              </SelectTrigger>
              <SelectContent>
                {initialSkill &&
                !(skills.data ?? []).some((entry) => entry.name === initialSkill.name) ? (
                  <SelectItem value={initialSkill.name}>{initialSkill.name}</SelectItem>
                ) : null}
                {(skills.data ?? []).map((entry) => (
                  <SelectItem key={entry.id} value={entry.name}>
                    {entry.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <p
          id={ids.fieldNote}
          role={fieldError || uploadError ? "alert" : undefined}
          className={
            fieldError || uploadError
              ? "min-h-5 text-small text-destructive"
              : "min-h-5 text-small text-muted-foreground tabular-nums"
          }
        >
          {fieldError ??
            (uploadError
              ? `Upload failed. ${errorMessage(uploadError, "Try again.")}`
              : upload
                ? uploadProgressText(upload)
                : startFrom === "link"
                  ? "It is added as a source. Nothing runs until you start a tool."
                  : startFrom === "file"
                    ? "MP4, MOV, MP3, WAV or M4A. It is added as a source."
                    : startFrom === "skill"
                      ? "The skill's stages are filled in on the pipeline."
                      : "Add sources once the project is open.")}
        </p>
      </fieldset>

      {create.isError ? (
        <p role="alert" className="text-small text-destructive">
          {errorMessage(create.error, "Couldn't create the project. Try again.")}
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={busy}>
          <ButtonLabel labels={["Create", "Uploading…", "Creating…"]}>
            {upload ? "Uploading…" : create.isPending ? "Creating…" : "Create"}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
