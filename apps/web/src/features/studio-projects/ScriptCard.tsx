import {
  STUDIO_SCRIPT_DRAFT_ROLE,
  type StudioArtifact,
  type StudioProjectDetail,
  type StudioRun,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import {
  BadgeCheckIcon,
  ChevronDownIcon,
  CopyIcon,
  EllipsisIcon,
  MessagesSquareIcon,
  PencilIcon,
  PenLineIcon,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { RelativeTime } from "@/components/RelativeTime";
import { MarkdownField } from "@/features/kb/MarkdownField";
import { errorMessage } from "@/lib/api";
import { skillCatalogueQueryOptions } from "./PipelineTab";
import { artifactQueryOptions, useCreateTextArtifact, useMarkFinal } from "./queries";
import { ProjectRunRow } from "./RunRow";
import { isAnalysis } from "./review";
import { SkillRunDialog } from "./SkillRunDialog";
import {
  activeSkillRun,
  finalOf,
  type ScriptVersion,
  scriptVersions,
  skillsForTextStage,
  stageSkillRuns,
} from "./skill-runs";

/** Whether the project shows the Script card: it has a script, an analysis or a script run. */
export function hasScriptCard(detail: StudioProjectDetail): boolean {
  return (
    scriptVersions(detail.artifacts).length > 0 ||
    detail.runs.some((run) => isAnalysis(run) && run.status === "succeeded") ||
    stageSkillRuns(detail.runs, "script").length > 0
  );
}

/** Who wrote a version and where: "by build-ladder v7 · Mac mini", "edited by Nipun". */
export function scriptAuthor(artifact: StudioArtifact, runs: readonly StudioRun[]): string {
  const run = artifact.runId ? runs.find((entry) => entry.id === artifact.runId) : undefined;
  if (run?.kind === "skill" && run.skill) {
    const version = run.skill.version !== null ? ` v${run.skill.version}` : "";
    return [
      `by ${run.skill.name}${version}`,
      run.device?.name ?? null,
      run.requestedVia === "chat" ? "asked in Chat" : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return artifact.origin === "user"
    ? `edited by ${artifact.createdBy.label}`
    : `by ${artifact.createdBy.label}`;
}

/** An edit in progress: the version it started from and the newest draft when it started. */
interface Edit {
  from: string;
  latestAtStart: string | null;
  text: string;
}

/**
 * The project's script (spec 3d): the version shown with a picker over every version, who wrote
 * it, Edit (a new version, origin `user`) and Mark as final; under it, the script run under way
 * and "Write a script" with the skills that write one. Versions are never overwritten.
 */
export function ScriptCard({
  detail,
  readOnly,
  onAskInChat,
  menuItems,
}: {
  detail: StudioProjectDetail;
  readOnly: boolean;
  /** Opens the project's Chat; left out where there is none. */
  onAskInChat?: () => void;
  /** Items added to the version's menu, such as "New idea from this script". */
  menuItems?: (version: StudioArtifact, text: string | null) => ReactNode;
}) {
  const id = useId();
  const { project, artifacts, runs } = detail;
  const versions = scriptVersions(artifacts);
  const drafts = versions.filter((version) => !version.final);
  const newestDraft = drafts.at(-1) ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const shown =
    versions.find((version) => version.artifact.id === selectedId) ??
    newestDraft ??
    versions.at(-1) ??
    null;
  const [edit, setEdit] = useState<Edit | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [writing, setWriting] = useState<{ skill?: string } | null>(null);
  const create = useCreateTextArtifact(project.id);
  const markFinal = useMarkFinal();
  const catalogue = useQuery(skillCatalogueQueryOptions());
  const stageSkill = project.pipeline.find((stage) => stage.key === "script")?.skill ?? null;
  const { first } = skillsForTextStage(catalogue.data ?? [], "script", stageSkill);
  const active = activeSkillRun(runs, "script");
  const latestRun = stageSkillRuns(runs, "script")[0];
  // A script run that failed after the newest version was saved stays in view until the next.
  const failed =
    latestRun?.status === "failed" &&
    (!newestDraft || latestRun.createdAt > newestDraft.artifact.createdAt)
      ? latestRun
      : null;
  const shownFinal = shown && !shown.final ? finalOf(shown.artifact, versions) : undefined;
  // The shown version's text: the viewer shows it and the editor starts from it.
  const shownText = useQuery({
    ...artifactQueryOptions(shown?.artifact.id ?? ""),
    enabled: shown !== null,
  });
  const text = shownText.data?.text ?? null;

  const save = (force: boolean) => {
    if (!edit || create.isPending) return;
    const latest = newestDraft?.artifact.id ?? null;
    if (!force && latest !== edit.latestAtStart && newestDraft) {
      setConflict(newestDraft.label);
      return;
    }
    const number = drafts.length + 1;
    create.mutate(
      {
        role: STUDIO_SCRIPT_DRAFT_ROLE,
        title: `Script v${number}`,
        text: edit.text,
        basedOn: edit.from,
      },
      {
        onSuccess: (artifact) => {
          setEdit(null);
          setConflict(null);
          setSelectedId(artifact.id);
          toast.success(`Saved as Script v${number}`);
        },
      },
    );
  };

  const actions = shown ? (
    <>
      <Select
        value={shown.artifact.id}
        onValueChange={(value) => {
          setSelectedId(value);
          setEdit(null);
          setConflict(null);
        }}
      >
        <SelectTrigger size="sm" aria-label="Script version" className="w-28 tabular-nums">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {versions.map((version) => (
            <SelectItem key={version.artifact.id} value={version.artifact.id}>
              {version.final ? version.artifact.title : version.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {readOnly || edit ? null : (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={shown.final || text === null}
            onClick={() =>
              setEdit({
                from: shown.artifact.id,
                latestAtStart: newestDraft?.artifact.id ?? null,
                text: text ?? "",
              })
            }
          >
            <PencilIcon aria-hidden="true" />
            Edit
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={shown.final || shownFinal !== undefined || markFinal.isPending}
            onClick={() =>
              markFinal.mutate(shown.artifact.id, {
                onSuccess: () => toast.success(`${shown.artifact.title} is final`),
                onError: (error) => toast.error(errorMessage(error)),
              })
            }
          >
            <ButtonLabel labels={["Mark as final", "Marking…"]}>
              {markFinal.isPending ? "Marking…" : "Mark as final"}
            </ButtonLabel>
          </Button>
        </>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`More for ${shown.artifact.title}`}>
            <EllipsisIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={text === null}
            onSelect={() =>
              void navigator.clipboard
                ?.writeText(text ?? "")
                .then(() => toast.success("Script copied"))
            }
          >
            <CopyIcon aria-hidden="true" />
            Copy text
          </DropdownMenuItem>
          {menuItems?.(shown.artifact, text)}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  ) : null;

  return (
    <SectionCard
      title="Script"
      note={shown && !edit ? <ScriptNote version={shown} runs={runs} /> : null}
      action={actions}
      contentClassName="flex flex-col gap-3"
    >
      {edit ? (
        <form
          noValidate
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            save(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "s" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              save(false);
            }
          }}
        >
          <MarkdownField
            id={`${id}-edit`}
            label={`Edit ${shown?.artifact.title ?? "the script"}`}
            value={edit.text}
            onChange={(text) => setEdit((current) => (current ? { ...current, text } : current))}
          />
          {conflict ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 rounded-md bg-status-amber/10 px-3 py-2 text-small text-text-2"
            >
              <span className="min-w-0 flex-1">
                {`Script ${conflict} was saved while you edited. Yours becomes the next version; nothing is overwritten.`}
              </span>
              <Button type="button" size="xs" variant="outline" onClick={() => save(true)}>
                {`Save as v${drafts.length + 1}`}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  setSelectedId(newestDraft?.artifact.id ?? null);
                  setEdit(null);
                  setConflict(null);
                }}
              >
                {`Show ${conflict}`}
              </Button>
            </div>
          ) : null}
          {create.isError ? (
            <p role="alert" className="text-small text-destructive">
              {errorMessage(create.error, "Couldn't save the script. Try again.")}
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <span className="text-small text-muted-foreground">
              {`Saves as Script v${drafts.length + 1} · ⌘S`}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() => {
                setEdit(null);
                setConflict(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={create.isPending || !edit.text.trim()}>
              <ButtonLabel labels={["Save version", "Saving…"]}>
                {create.isPending ? "Saving…" : "Save version"}
              </ButtonLabel>
            </Button>
          </div>
        </form>
      ) : shown ? (
        <ScriptText artifact={shown.artifact} final={shown.final || shownFinal !== undefined} />
      ) : (
        <p className="text-muted-foreground text-sm">
          No script yet. A script skill writes one from the analysis.
        </p>
      )}

      {active || failed ? (
        <ol aria-label="Script runs" className="flex flex-col gap-1">
          {[active, failed]
            .filter((run): run is StudioRun => run !== null)
            .map((run) => (
              <ProjectRunRow key={run.id} run={run} agentOnline readOnly={readOnly} />
            ))}
        </ol>
      ) : null}

      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={active !== null}>
                <PenLineIcon aria-hidden="true" />
                Write a script
                <ChevronDownIcon aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {first.length > 0 ? <DropdownMenuLabel>Script skills</DropdownMenuLabel> : null}
              {first.map((skill) => (
                <DropdownMenuItem key={skill.id} onSelect={() => setWriting({ skill: skill.name })}>
                  <span className="font-mono text-sm">{skill.name}</span>
                </DropdownMenuItem>
              ))}
              {first.length > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem onSelect={() => setWriting({})}>Other skill…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {onAskInChat ? (
            <Button size="sm" variant="ghost" onClick={onAskInChat}>
              <MessagesSquareIcon aria-hidden="true" />
              Ask in chat
            </Button>
          ) : null}
        </div>
      )}

      <SkillRunDialog
        detail={detail}
        stage="script"
        {...(writing?.skill ? { skill: writing.skill } : {})}
        open={writing !== null}
        onOpenChange={(open) => {
          if (!open) setWriting(null);
        }}
      />
    </SectionCard>
  );
}

function ScriptNote({ version, runs }: { version: ScriptVersion; runs: readonly StudioRun[] }) {
  return (
    <span data-slot="script-byline" className="flex min-w-0 items-center gap-1 truncate">
      <span className="truncate">{scriptAuthor(version.artifact, runs)}</span>
      <span aria-hidden="true">·</span>
      <RelativeTime value={version.artifact.createdAt} format="relative" />
    </span>
  );
}

/** A version's text, as written: line breaks kept, nothing rendered as markup. */
function ScriptText({ artifact, final }: { artifact: StudioArtifact; final: boolean }) {
  const query = useQuery(artifactQueryOptions(artifact.id));
  return (
    <div className="flex min-h-24 flex-col gap-1.5">
      {final ? (
        <span className="inline-flex items-center gap-1 self-start rounded-sm bg-status-green/10 px-1.5 py-0.5 text-2xs text-status-green">
          <BadgeCheckIcon aria-hidden="true" className="size-3" />
          Final
        </span>
      ) : null}
      {query.isPending ? (
        <div aria-hidden="true" className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
        </div>
      ) : query.isError ? (
        <p role="alert" className="text-destructive text-sm">
          {errorMessage(query.error, "Couldn't load this version.")}
        </p>
      ) : (
        <ScrollArea
          aria-label={artifact.title}
          role="region"
          viewportClassName="max-h-80"
          className="rounded-md bg-muted"
        >
          <pre className="whitespace-pre-wrap break-words px-3 py-2 font-sans text-body text-text-2 leading-relaxed">
            {query.data.text ?? ""}
          </pre>
        </ScrollArea>
      )}
    </div>
  );
}
