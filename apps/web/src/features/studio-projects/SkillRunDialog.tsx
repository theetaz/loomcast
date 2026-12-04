import {
  PROGRESS_STEP_LABELS,
  type ProgressStepKey,
  STUDIO_LIMITS,
  type StudioProjectDetail,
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
import { Label } from "@loomcast/ui/components/label";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Textarea } from "@loomcast/ui/components/textarea";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api";
import { skillCatalogueQueryOptions } from "./PipelineTab";
import { useStartSkillRun } from "./queries";
import { defaultContextIds, readableArtifacts, skillsForTextStage } from "./skill-runs";

/**
 * Runs a text stage's skill on the project (spec 3d): the skill (the stage's own first, then
 * those that write what the stage makes), "What should change?" in the owner's words, and the
 * artifacts it reads (by default the pinned ones and the newest analysis and transcript). The run
 * waits for a studio Mac like any other.
 */
export function SkillRunDialog({
  detail,
  stage,
  skill,
  open,
  onOpenChange,
}: {
  detail: StudioProjectDetail;
  stage: ProgressStepKey;
  /** The skill to start with; the stage's own skill when left out. */
  skill?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-130">
        {open ? (
          <SkillRunForm
            detail={detail}
            stage={stage}
            skill={skill}
            onStarted={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SkillRunForm({
  detail,
  stage,
  skill: initialSkill,
  onStarted,
}: {
  detail: StudioProjectDetail;
  stage: ProgressStepKey;
  skill: string | undefined;
  onStarted: () => void;
}) {
  const id = useId();
  const { project, artifacts } = detail;
  const stageSkill = project.pipeline.find((entry) => entry.key === stage)?.skill ?? null;
  const catalogue = useQuery(skillCatalogueQueryOptions());
  const { first, others } = skillsForTextStage(catalogue.data ?? [], stage, stageSkill);
  const [picked, setPicked] = useState(initialSkill ?? "");
  const skill = picked || first[0]?.name || "";
  const [instruction, setInstruction] = useState("");
  const readable = readableArtifacts(artifacts);
  const [context, setContext] = useState(() => new Set(defaultContextIds(artifacts)));
  const [problem, setProblem] = useState<string | null>(null);
  const start = useStartSkillRun(project.id);
  const label = PROGRESS_STEP_LABELS[stage];
  const writesScript = stage === "script";

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (start.isPending) return;
    if (!skill) {
      setProblem("Choose a skill.");
      return;
    }
    if (context.size > STUDIO_LIMITS.contextArtifacts) {
      setProblem(`A run reads at most ${STUDIO_LIMITS.contextArtifacts} artifacts.`);
      return;
    }
    const words = instruction.trim();
    start.mutate(
      {
        purpose: "stage",
        stage,
        skill: { name: skill, version: null },
        ...(words ? { instruction: words } : {}),
        ...(context.size > 0 ? { contextArtifactIds: [...context] } : {}),
      },
      {
        onSuccess: () => {
          onStarted();
          toast.success(`${skill} queued`, {
            description: writesScript
              ? "It writes the next script version when a studio Mac is free."
              : "It starts when a studio Mac is free.",
          });
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{writesScript ? "Write a script" : `Run ${label}`}</DialogTitle>
        <DialogDescription>
          {writesScript
            ? "A script skill writes a new version from what the project has. Earlier versions stay."
            : `Runs the ${label} stage's skill on what the project has. It writes text into the project.`}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-skill`}>Skill</Label>
        <Select
          value={skill}
          onValueChange={(value) => {
            setPicked(value);
            setProblem(null);
          }}
        >
          <SelectTrigger id={`${id}-skill`} className="w-full font-mono">
            <SelectValue placeholder={catalogue.isPending ? "Loading skills…" : "Choose a skill"} />
          </SelectTrigger>
          <SelectContent>
            {first.length > 0 ? (
              <SelectGroup>
                <SelectLabel>{`For ${label}`}</SelectLabel>
                {first.map((entry) => (
                  <SelectItem key={entry.id} value={entry.name} className="font-mono">
                    {entry.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            ) : null}
            {others.length > 0 ? (
              <SelectGroup>
                <SelectLabel>Other skills that write text</SelectLabel>
                {others.map((entry) => (
                  <SelectItem key={entry.id} value={entry.name} className="font-mono">
                    {entry.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            ) : null}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-instruction`}>What should change?</Label>
        <Textarea
          id={`${id}-instruction`}
          value={instruction}
          rows={3}
          maxLength={STUDIO_LIMITS.instruction}
          placeholder={writesScript ? "Make the hook a question and keep five rungs." : "Optional"}
          aria-describedby={`${id}-instruction-count`}
          onChange={(event) => setInstruction(event.target.value)}
        />
        <p
          id={`${id}-instruction-count`}
          className="text-right text-small text-muted-foreground tabular-nums"
        >
          {`${instruction.length} / ${STUDIO_LIMITS.instruction}`}
        </p>
      </div>

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 font-medium text-control">It reads</legend>
        {readable.length === 0 ? (
          <p className="text-small text-muted-foreground">
            The project has no text yet. The skill starts from the brief.
          </p>
        ) : (
          <ScrollArea viewportClassName="max-h-48">
            <ul aria-label="Artifacts it reads" className="grid gap-1.5">
              {readable.map((artifact) => (
                <li key={artifact.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`${id}-read-${artifact.id}`}
                    checked={context.has(artifact.id)}
                    onCheckedChange={(checked) =>
                      setContext((current) => {
                        const next = new Set(current);
                        if (checked === true) next.add(artifact.id);
                        else next.delete(artifact.id);
                        return next;
                      })
                    }
                  />
                  <Label
                    htmlFor={`${id}-read-${artifact.id}`}
                    className="min-w-0 truncate font-normal"
                  >
                    {artifact.title}
                  </Label>
                  <span className="ml-auto shrink-0 font-mono text-2xs text-muted-foreground">
                    {artifact.role}
                  </span>
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}
      </fieldset>

      {problem || start.isError ? (
        <p role="alert" className="text-small text-destructive">
          {problem ?? errorMessage(start.error, "Couldn't start the run. Try again.")}
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={start.isPending || !skill}>
          <ButtonLabel labels={[writesScript ? "Write it" : "Run", "Starting…"]}>
            {start.isPending ? "Starting…" : writesScript ? "Write it" : "Run"}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
