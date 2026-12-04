import {
  PROGRESS_STEP_LABELS,
  PROGRESS_STEP_STATUSES,
  type ProgressStepKey,
  type ProgressStepStatus,
  type SkillCatalogEntry,
  type SkillRef,
  STUDIO_LIMITS,
  type StudioProjectDetail,
  type StudioRun,
  type StudioStage,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@loomcast/ui/components/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { Input } from "@loomcast/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@loomcast/ui/components/popover";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@loomcast/ui/components/tooltip";
import { cn } from "@loomcast/ui/lib/cn";
import { queryOptions, useQuery } from "@tanstack/react-query";
import {
  ChevronDownIcon,
  ChevronsUpDownIcon,
  LoaderCircleIcon,
  PlayIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { STAGE_STATUS_LABELS } from "./format";
import { useSetPipeline, useUpdateProject } from "./queries";
import { runLabel } from "./run-words";
import { SkillRunDialog } from "./SkillRunDialog";
import { REPORTED_BY } from "./StagePopover";
import { activeSkillRun, stageRunnable } from "./skill-runs";

/** The skills catalogue with each skill's stages and tools, for the pipeline's pickers. */
export function skillCatalogueQueryOptions() {
  return queryOptions({
    queryKey: ["studio", "skills"] as const,
    queryFn: ({ signal }) => api.request("skills.list", { signal }),
    select: (list) => list.items,
    staleTime: 5 * 60_000,
  });
}

/** Skills that declare `stage` first, then the rest, each by name. */
export function skillsForStage(skills: readonly SkillCatalogEntry[], stage: ProgressStepKey) {
  const byName = (a: SkillCatalogEntry, b: SkillCatalogEntry) => a.name.localeCompare(b.name);
  return {
    matching: skills.filter((skill) => skill.stages.includes(stage)).sort(byName),
    others: skills.filter((skill) => !skill.stages.includes(stage)).sort(byName),
  };
}

/** A recipe: a skill of kind `recipe`, or one that declares several stages. */
export function recipesOf(skills: readonly SkillCatalogEntry[]): SkillCatalogEntry[] {
  return skills
    .filter((skill) => skill.kind === "recipe" || skill.stages.length > 1)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Said over Run on a stage whose skill does not write text: it runs on the Mac for now. */
export const RUNS_ON_MAC = "Runs on the Mac with Claude Code for now";

/**
 * The project's arrangement: one row per stage with its status, the skill it uses (picked from
 * the catalogue, the stage's own skills first), the tools that skill uses and a note. A recipe
 * fills every stage it names and leaves the others. A stage whose status a progress report sets
 * is locked and says so. Stage order is fixed. A stage whose skill writes text (script, ideas,
 * research, analysis) has Run, which runs the skill in the project; the others run on the Mac.
 */
export function PipelineTab({
  detail,
  readOnly,
}: {
  detail: StudioProjectDetail;
  readOnly: boolean;
}) {
  const { project } = detail;
  const skills = useQuery(skillCatalogueQueryOptions());
  const [running, setRunning] = useState<StudioStage | null>(null);
  const setPipeline = useSetPipeline(project.id);
  const update = useUpdateProject(project.id);
  const catalogue = skills.data ?? [];
  const recipes = recipesOf(catalogue);

  const change = (stages: Parameters<typeof setPipeline.mutate>[0]["stages"]) =>
    setPipeline.mutate(
      { stages },
      { onError: (error) => toast.error(errorMessage(error, "Couldn't change the pipeline.")) },
    );

  const applyRecipe = (recipe: SkillCatalogEntry) => {
    const ref: SkillRef = { name: recipe.name, version: null };
    const stages = recipe.stages.length > 0 ? recipe.stages : [];
    if (stages.length > 0) change(stages.map((key) => ({ key, skill: ref })));
    update.mutate({ recipe: ref }, { onError: (error) => toast.error(errorMessage(error)) });
  };

  return (
    <SectionCard
      title="Pipeline"
      note={project.recipe ? `Recipe: ${project.recipe.name}` : "The skill each stage uses"}
      flush
      action={
        readOnly ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={recipes.length === 0}>
                Apply a recipe
                <ChevronDownIcon aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Fills the stages the recipe names</DropdownMenuLabel>
              {recipes.map((recipe) => (
                <DropdownMenuItem key={recipe.id} onSelect={() => applyRecipe(recipe)}>
                  <span className="font-mono text-sm">{recipe.name}</span>
                  <span className="ml-auto pl-3 text-muted-foreground text-xs tabular-nums">
                    {recipe.stages.length} stages
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    >
      <ScrollArea orientation="horizontal">
        <table aria-label="Pipeline" className="w-full min-w-[52rem] text-control">
          <thead>
            <tr className="border-divider border-b text-left text-muted-foreground text-small">
              <th scope="col" className="px-(--card-pad) py-2 font-normal">
                Stage
              </th>
              <th scope="col" className="px-2 py-2 font-normal">
                Status
              </th>
              <th scope="col" className="px-2 py-2 font-normal">
                Skill
              </th>
              <th scope="col" className="px-2 py-2 font-normal">
                Tools the skill uses
              </th>
              <th scope="col" className="px-2 py-2 font-normal">
                Note
              </th>
              <th scope="col" className="px-(--card-pad) py-2 font-normal">
                <span className="sr-only">Run or skip</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {project.pipeline.map((stage) => (
              <PipelineRow
                key={stage.key}
                stage={stage}
                catalogue={catalogue}
                readOnly={readOnly}
                pending={setPipeline.isPending}
                onChange={(fields) => change([{ key: stage.key, ...fields }])}
                activeRun={activeSkillRun(detail.runs, stage.key)}
                onRun={() => setRunning(stage)}
              />
            ))}
          </tbody>
        </table>
      </ScrollArea>
      <SkillRunDialog
        detail={detail}
        stage={running?.key ?? "script"}
        {...(running?.skill ? { skill: running.skill.name } : {})}
        open={running !== null}
        onOpenChange={(open) => {
          if (!open) setRunning(null);
        }}
      />
    </SectionCard>
  );
}

type StageFields = { status?: ProgressStepStatus; skill?: SkillRef | null; note?: string | null };

function PipelineRow({
  stage,
  catalogue,
  readOnly,
  pending,
  onChange,
  activeRun,
  onRun,
}: {
  stage: StudioStage;
  catalogue: readonly SkillCatalogEntry[];
  readOnly: boolean;
  pending: boolean;
  onChange: (fields: StageFields) => void;
  /** The stage's skill run that is queued or running. */
  activeRun: StudioRun | null;
  onRun: () => void;
}) {
  const label = PROGRESS_STEP_LABELS[stage.key];
  const reported = stage.statusSource === "reported";
  const skill = stage.skill ? catalogue.find((entry) => entry.name === stage.skill?.name) : null;
  const [note, setNote] = useState(stage.note ?? "");

  return (
    <tr className="border-divider border-b last:border-b-0" aria-label={label}>
      <th scope="row" className="px-(--card-pad) py-2 text-left font-medium text-foreground">
        {label}
      </th>
      <td className="px-2 py-2">
        <div className="flex flex-col gap-0.5">
          <Select
            value={stage.status}
            disabled={readOnly || reported || pending}
            onValueChange={(value) => onChange({ status: value as ProgressStepStatus })}
          >
            <SelectTrigger size="sm" aria-label={`${label} status`} className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROGRESS_STEP_STATUSES.map((status) => (
                <SelectItem key={status} value={status}>
                  {STAGE_STATUS_LABELS[status]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {reported ? <span className="text-2xs text-muted-foreground">{REPORTED_BY}</span> : null}
        </div>
      </td>
      <td className="px-2 py-2">
        <SkillPicker
          stage={stage.key}
          value={stage.skill}
          catalogue={catalogue}
          disabled={readOnly || pending}
          onChange={(next) => onChange({ skill: next })}
        />
      </td>
      <td className="max-w-56 px-2 py-2 font-mono text-2xs text-text-2">
        {skill && skill.tools.length > 0 ? (
          skill.tools.join(", ")
        ) : (
          <span className="text-muted-foreground">n/a</span>
        )}
      </td>
      <td className="px-2 py-2">
        <Input
          aria-label={`${label} note`}
          value={note}
          disabled={readOnly}
          maxLength={STUDIO_LIMITS.stageNote}
          className="h-(--control-h-sm) min-w-40"
          onChange={(event) => setNote(event.target.value)}
          onBlur={() => {
            const next = note.trim();
            if (next !== (stage.note ?? "")) onChange({ note: next || null });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </td>
      <td className="px-(--card-pad) py-2">
        <div className="flex items-center justify-end gap-1">
          {readOnly ? null : (
            <StageRun
              stage={stage}
              label={label}
              runnable={stageRunnable(stage.skill, catalogue)}
              activeRun={activeRun}
              onRun={onRun}
            />
          )}
          {readOnly || reported ? null : (
            <Button
              size="xs"
              variant="ghost"
              disabled={stage.status === "skipped" || pending}
              aria-label={`Skip ${label}`}
              onClick={() => onChange({ status: "skipped" })}
            >
              Skip stage
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

/**
 * Run on a stage: the run under way when there is one; Run when the stage's skill writes text;
 * otherwise (a skill that makes voice, visuals or video) a Run that says it runs on the Mac.
 */
function StageRun({
  stage,
  label,
  runnable,
  activeRun,
  onRun,
}: {
  stage: StudioStage;
  label: string;
  runnable: boolean;
  activeRun: StudioRun | null;
  onRun: () => void;
}) {
  if (activeRun) {
    return (
      <span
        data-slot="stage-run"
        className="inline-flex min-h-6 items-center gap-1.5 text-small text-muted-foreground"
      >
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-3.5 text-status-blue motion-safe:animate-spin"
        />
        {`${runLabel(activeRun)} ${activeRun.status === "running" ? "running" : "queued"}`}
        {activeRun.device ? ` on ${activeRun.device.name}` : ""}
      </span>
    );
  }
  if (!stage.skill) return null;
  if (runnable) {
    return (
      <Button size="xs" variant="outline" aria-label={`Run ${label}`} onClick={onRun}>
        <PlayIcon aria-hidden="true" />
        Run
      </Button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="xs"
          variant="ghost"
          aria-disabled="true"
          aria-label={`Run ${label}`}
          className="opacity-50"
          onClick={(event) => event.preventDefault()}
        >
          <PlayIcon aria-hidden="true" />
          Run
        </Button>
      </TooltipTrigger>
      <TooltipContent>{RUNS_ON_MAC}</TooltipContent>
    </Tooltip>
  );
}

/** A combobox over the skills catalogue: the stage's own skills first, then the rest. */
function SkillPicker({
  stage,
  value,
  catalogue,
  disabled,
  onChange,
}: {
  stage: ProgressStepKey;
  value: SkillRef | null;
  catalogue: readonly SkillCatalogEntry[];
  disabled: boolean;
  onChange: (next: SkillRef | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const label = PROGRESS_STEP_LABELS[stage];
  const { matching, others } = skillsForStage(catalogue, stage);
  const pick = (name: string) => {
    setOpen(false);
    if (name !== value?.name) onChange({ name, version: null });
  };
  return (
    <div className="flex items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            role="combobox"
            aria-expanded={open}
            aria-label={`${label} skill`}
            disabled={disabled}
            className={cn("w-56 justify-between font-mono", !value && "text-muted-foreground")}
          >
            <span className="truncate">
              {value
                ? `${value.name}${value.version !== null ? ` v${value.version}` : ""}`
                : "No skill"}
            </span>
            <ChevronsUpDownIcon aria-hidden="true" className="opacity-60" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="start">
          <Command>
            <CommandInput placeholder="Find a skill" aria-label="Find a skill" />
            <CommandList>
              <CommandEmpty>No skill has that name.</CommandEmpty>
              {matching.length > 0 ? (
                <CommandGroup heading={`For ${label}`}>
                  {matching.map((skill) => (
                    <CommandItem key={skill.id} value={skill.name} onSelect={pick}>
                      <span className="font-mono text-sm">{skill.name}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
              <CommandGroup heading={matching.length > 0 ? "Other skills" : "Skills"}>
                {others.map((skill) => (
                  <CommandItem key={skill.id} value={skill.name} onSelect={pick}>
                    <span className="font-mono text-sm">{skill.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value && !disabled ? (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={`Clear the ${label} skill`}
          onClick={() => onChange(null)}
        >
          <XIcon aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
