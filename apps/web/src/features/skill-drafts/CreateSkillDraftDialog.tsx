import {
  isLiveSkillDraftStatus,
  SKILL_DRAFT_MAKES,
  type SkillDraftMakes,
  STUDIO_LIMITS,
  type StudioProjectDetail,
  type Workspace,
} from "@loomcast/contracts";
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
import { RadioGroup, RadioGroupItem } from "@loomcast/ui/components/radio-group";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Textarea } from "@loomcast/ui/components/textarea";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useId, useMemo, useState } from "react";
import { ErrorState } from "@/components/ErrorState";
import { skillCatalogQueryOptions } from "@/features/skills/queries";
import { projectQueryOptions } from "@/features/studio-projects/queries";
import { errorMessage, isApiError } from "@/lib/api";
import {
  defaultLearnFrom,
  draftNameProblem,
  learnFromOptions,
  MAX_LEARN_FROM,
  pickAnalysisRun,
  sourceHandle,
  suggestedDraftName,
} from "./create";
import { skillDraftsQueryOptions, useCreateSkillDraft } from "./queries";

export const SKILL_DRAFT_MAKES_LABELS: Record<SkillDraftMakes, string> = {
  script: "Script",
  visuals: "Visuals (storyboard and shot plan)",
  both: "Both",
};

export interface CreateSkillDraftDialogProps {
  workspace: Pick<Workspace, "id" | "slug">;
  /** The project to learn from; the dialog is open while it is set. */
  projectId: string | null;
  /** The analysis (or eye review) to learn from; the newest reviewed one when left out. */
  runId?: string | null;
  onClose: () => void;
}

/**
 * "Create a skill from this analysis": what the skill makes, its name, the artifacts it learns
 * from and notes for the author. Creating queues an author run and opens the draft, which an
 * agent fills in; nothing is published until a person publishes it.
 */
export function CreateSkillDraftDialog({
  workspace,
  projectId,
  runId = null,
  onClose,
}: CreateSkillDraftDialogProps) {
  const project = useQuery({
    ...projectQueryOptions(projectId ?? ""),
    enabled: projectId !== null,
  });
  return (
    <Dialog open={projectId !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-xl">
        {project.data ? (
          <CreateForm
            key={project.data.project.id}
            workspace={workspace}
            detail={project.data}
            runId={runId}
          />
        ) : project.isError ? (
          <>
            <DialogHeader>
              <DialogTitle>Create a skill from this analysis</DialogTitle>
            </DialogHeader>
            <ErrorState
              size="compact"
              title={
                isApiError(project.error, 404) ? "Project not found" : "Couldn't load the project"
              }
              error={project.error}
              onRetry={isApiError(project.error, 404) ? undefined : () => void project.refetch()}
              retrying={project.isFetching}
            />
          </>
        ) : (
          <CreateFormSkeleton />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreateForm({
  workspace,
  detail,
  runId,
}: {
  workspace: Pick<Workspace, "id" | "slug">;
  detail: StudioProjectDetail;
  runId: string | null;
}) {
  const ids = {
    name: useId(),
    nameNote: useId(),
    makes: useId(),
    notes: useId(),
    learn: useId(),
  };
  const navigate = useNavigate();
  const create = useCreateSkillDraft(workspace.id);
  const catalogue = useQuery(skillCatalogQueryOptions(workspace.id));
  const drafts = useQuery(skillDraftsQueryOptions(workspace.id, null));
  const analysis = useMemo(() => pickAnalysisRun(detail, runId), [detail, runId]);
  const options = useMemo(() => learnFromOptions(detail.artifacts), [detail.artifacts]);

  const [makes, setMakes] = useState<SkillDraftMakes>("script");
  const [name, setName] = useState(() => suggestedDraftName(workspace.slug, detail, analysis));
  const [chosen, setChosen] = useState<Set<string>>(
    () => new Set(defaultLearnFrom(detail, analysis)),
  );
  const [notes, setNotes] = useState("");
  const [touched, setTouched] = useState(false);
  const [serverNameError, setServerNameError] = useState<string | null>(null);

  const publishedNames = useMemo(
    () => new Set((catalogue.data ?? []).map((skill) => skill.name)),
    [catalogue.data],
  );
  const openDraftNames = useMemo(
    () =>
      new Set(
        (drafts.data ?? [])
          .filter((draft) => isLiveSkillDraftStatus(draft.status))
          .map((draft) => draft.name.toLowerCase()),
      ),
    [drafts.data],
  );
  const nameError =
    serverNameError ??
    draftNameProblem(name.trim(), {
      workspaceSlug: workspace.slug,
      publishedNames,
      openDraftNames,
    });
  const showNameError = touched && nameError !== null;
  const handle = sourceHandle(detail, analysis);
  const full = chosen.size >= MAX_LEARN_FROM;

  const toggle = (id: string, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (nameError !== null || chosen.size === 0 || create.isPending) return;
    const instruction = notes.trim();
    create.mutate(
      {
        name: name.trim(),
        studioProjectId: detail.project.id,
        makes,
        // In the order the list shows them.
        sourceArtifactIds: options.filter((a) => chosen.has(a.id)).map((a) => a.id),
        ...(instruction ? { instruction } : {}),
      },
      {
        onSuccess: (draft) =>
          void navigate({
            to: "/w/$workspace/studio/skills/drafts/$draftId",
            params: { workspace: workspace.slug, draftId: draft.id },
          }),
        onError: (error) => {
          if (isApiError(error, 409)) setServerNameError(error.message);
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Create a skill from this analysis</DialogTitle>
        <DialogDescription>
          An agent drafts the skill's files from what you choose. You review and edit them, and only
          you can publish it.
        </DialogDescription>
      </DialogHeader>

      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-medium text-control">What it makes</legend>
        <RadioGroup
          value={makes}
          onValueChange={(value) => setMakes(value as SkillDraftMakes)}
          className="grid gap-2 sm:grid-cols-[auto_1fr_auto]"
        >
          {SKILL_DRAFT_MAKES.map((value) => (
            <Label
              key={value}
              htmlFor={`${ids.makes}-${value}`}
              className="flex items-center gap-2 font-normal"
            >
              <RadioGroupItem id={`${ids.makes}-${value}`} value={value} />
              {SKILL_DRAFT_MAKES_LABELS[value]}
            </Label>
          ))}
        </RadioGroup>
      </fieldset>

      <div className="grid gap-1.5">
        <Label htmlFor={ids.name}>Name</Label>
        <Input
          id={ids.name}
          value={name}
          autoComplete="off"
          spellCheck={false}
          maxLength={64}
          className="font-mono"
          aria-invalid={showNameError ? true : undefined}
          aria-describedby={ids.nameNote}
          onChange={(event) => {
            setName(event.target.value.toLowerCase());
            setServerNameError(null);
            setTouched(true);
          }}
        />
        <p
          id={ids.nameNote}
          className={
            showNameError ? "text-small text-destructive" : "text-small text-muted-foreground"
          }
        >
          {showNameError
            ? nameError
            : `Published skills are global. Names start with "${workspace.slug}-".`}
        </p>
      </div>

      <fieldset className="grid min-w-0 gap-1.5">
        <legend className="mb-1.5 flex w-full items-baseline gap-2 font-medium text-control">
          Learn from
          <span className="ml-auto font-normal text-muted-foreground text-small tabular-nums">
            {chosen.size} of {MAX_LEARN_FROM}
          </span>
        </legend>
        {analysis ? (
          <p className="text-muted-foreground text-small">
            To begin with: the workflow, video, script and storyboard of the{" "}
            {analysis.kind === "review" || analysis.data.reviewed === true
              ? "analysis checked by eye"
              : "newest analysis"}
            {handle ? ` of @${handle}` : ""}, the final script and pinned notes.
          </p>
        ) : null}
        {options.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-4 text-muted-foreground text-sm">
            This project has no outputs yet. Analyse a source first.
          </p>
        ) : (
          <ScrollArea className="rounded-md border" viewportClassName="max-h-56">
            <ul aria-label="Artifacts to learn from" className="grid gap-0.5 p-1.5">
              {options.map((artifact) => {
                const id = `${ids.learn}-${artifact.id}`;
                const on = chosen.has(artifact.id);
                return (
                  <li key={artifact.id}>
                    <Label
                      htmlFor={id}
                      className="flex min-w-0 items-center gap-2 rounded-sm px-1.5 py-1 font-normal hover:bg-muted"
                    >
                      <Checkbox
                        id={id}
                        checked={on}
                        disabled={!on && full}
                        onCheckedChange={(value) => toggle(artifact.id, value === true)}
                      />
                      <span className="min-w-0 flex-1 truncate">{artifact.title}</span>
                      <span className="shrink-0 font-mono text-muted-foreground text-xs">
                        {artifact.role}
                      </span>
                    </Label>
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        )}
        {touched && chosen.size === 0 && options.length > 0 ? (
          <p role="alert" className="text-small text-destructive">
            Choose at least one artifact.
          </p>
        ) : null}
      </fieldset>

      <div className="grid gap-1.5">
        <Label htmlFor={ids.notes}>
          Notes for the author <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Textarea
          id={ids.notes}
          value={notes}
          rows={3}
          maxLength={STUDIO_LIMITS.instruction}
          placeholder="Keep the ladder to five rungs. Hooks are questions."
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>

      {create.isError && !serverNameError ? (
        <p role="alert" className="text-small text-destructive">
          {errorMessage(create.error, "Couldn't start the draft. Try again.")}
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={create.isPending || options.length === 0}>
          <ButtonLabel labels={["Create draft", "Creating…"]}>
            {create.isPending ? "Creating…" : "Create draft"}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The form's placeholder while the project loads, at about its height. */
function CreateFormSkeleton() {
  return (
    <div aria-busy="true" className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Create a skill from this analysis</DialogTitle>
        <DialogDescription>Loading the project…</DialogDescription>
      </DialogHeader>
      <Skeleton className="h-5 w-72" />
      <Skeleton className="h-(--control-h) w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-20 w-full" />
    </div>
  );
}
