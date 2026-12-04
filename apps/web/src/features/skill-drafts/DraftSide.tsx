import {
  PROGRESS_STEP_LABELS,
  type SkillDraft,
  type SkillDraftCheck,
  type SkillDraftCheckLevel,
  type SkillFile,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { SKILL_OUTPUT_LABELS, toolLabel } from "@/features/skills/catalogue";
import { projectQueryOptions } from "@/features/studio-projects/queries";
import { errorMessage } from "@/lib/api";
import { readManifest } from "./manifest";
import { skillDraftChecksQueryOptions } from "./queries";

const LEVEL_TONES: Record<SkillDraftCheckLevel, StatusTone> = {
  ok: "green",
  warning: "amber",
  error: "red",
};

const LEVEL_WORDS: Record<SkillDraftCheckLevel, string> = {
  ok: "Passed",
  warning: "Warning",
  error: "Error",
};

/** What the person should do about a check, under its message. */
const CHECK_HINTS: Record<string, string> = {
  source_match: "A post's own words must not become instructions. Rewrite or remove these lines.",
};

/**
 * The server's checks of the saved files, read again after every save. Errors block publishing;
 * warnings (a line that matches the source) do not. A check's lines open the file they are in.
 */
export function ChecksCard({
  draftId,
  dirty,
  onOpenLine,
  className,
}: {
  draftId: string;
  /** Unsaved changes: the checks describe the saved files. */
  dirty: boolean;
  onOpenLine: (path: string, line: number) => void;
  className?: string;
}) {
  const query = useQuery(skillDraftChecksQueryOptions(draftId));
  return (
    <SectionCard
      title="Checks"
      headingLevel={2}
      note={dirty ? "of the saved files" : "on every save"}
      className={className}
      contentClassName="flex-1"
    >
      {query.data ? (
        <ul aria-label="Checks" className="grid content-start gap-2 text-sm">
          {query.data.checks.map((check) => (
            <CheckRow key={check.id} check={check} onOpenLine={onOpenLine} />
          ))}
        </ul>
      ) : query.isError ? (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm">
          <p className="text-destructive">
            {errorMessage(query.error, "Couldn't run the checks.")}
          </p>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <div aria-busy="true" className="grid gap-2">
          {[0, 1, 2, 3, 4].map((row) => (
            <Skeleton key={row} className="h-5 w-full" />
          ))}
        </div>
      )}
    </SectionCard>
  );
}

function CheckRow({
  check,
  onOpenLine,
}: {
  check: SkillDraftCheck;
  onOpenLine: (path: string, line: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const lines = check.lines ?? [];
  const hint = check.level === "ok" ? undefined : CHECK_HINTS[check.id];
  return (
    <li data-check={check.id} data-level={check.level} className="flex min-w-0 items-start gap-2">
      <StatusDot tone={LEVEL_TONES[check.level]} className="mt-[0.4rem]" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-text-2">
          <span className="sr-only">{LEVEL_WORDS[check.level]}: </span>
          {check.message}
          {lines.length > 0 ? (
            <>
              {" "}
              <button
                type="button"
                aria-expanded={open}
                aria-label={
                  open ? `Hide the lines of ${check.message}` : `Show the lines of ${check.message}`
                }
                onClick={() => setOpen((value) => !value)}
                className="rounded-sm text-foreground underline decoration-border underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {open ? "Hide" : "Show"}
              </button>
            </>
          ) : null}
        </p>
        {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
        {open ? (
          <ul aria-label={`Lines of ${check.message}`} className="grid gap-1">
            {lines.map((line) => (
              <li key={`${line.path}:${line.line}`}>
                <button
                  type="button"
                  onClick={() => onOpenLine(line.path, line.line)}
                  className="flex w-full min-w-0 flex-col rounded-md bg-muted px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-mono text-muted-foreground text-xs tabular-nums">
                    {line.path}:{line.line}
                  </span>
                  <span className="break-words text-foreground text-xs">{line.text}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

/** The project artifacts the draft learned from, by title; or the skill it forks. */
export function LearnedFromCard({ draft, className }: { draft: SkillDraft; className?: string }) {
  const project = useQuery({
    ...projectQueryOptions(draft.studioProjectId ?? ""),
    enabled: draft.studioProjectId !== null && draft.sourceArtifactIds.length > 0,
  });
  const artifacts = project.data?.artifacts ?? [];
  let body: ReactNode;
  if (draft.basedOn) {
    body = (
      <p className="font-mono">
        {draft.basedOn.name}
        {draft.basedOn.version === null ? "" : ` v${draft.basedOn.version}`}
      </p>
    );
  } else if (draft.sourceArtifactIds.length === 0) {
    body = <p className="text-muted-foreground">Nothing named.</p>;
  } else if (project.isPending) {
    body = draft.sourceArtifactIds.map((id) => <Skeleton key={id} className="h-4 w-full" />);
  } else {
    body = (
      <ul aria-label="Learned from" className="grid gap-1">
        {draft.sourceArtifactIds.map((id) => {
          const artifact = artifacts.find((entry) => entry.id === id);
          return (
            <li key={id} className="flex min-w-0 items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate">
                {artifact ? artifact.title : "A removed output"}
              </span>
              {artifact ? (
                <span className="shrink-0 font-mono text-muted-foreground text-xs">
                  {artifact.role}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <SectionCard
      title={draft.basedOn ? "Forked from" : "Learned from"}
      className={className}
      contentClassName="grid flex-1 content-start gap-1.5 text-sm text-text-2"
    >
      {body}
    </SectionCard>
  );
}

/**
 * What `skill.json` declares, from the working files so it follows unsaved edits. `action` is the
 * card's link to edit the manifest as a form.
 */
export function DeclaresCard({
  files,
  action,
  className,
}: {
  files: readonly SkillFile[];
  action?: ReactNode;
  className?: string;
}) {
  const read = readManifest(files);
  return (
    <SectionCard
      title="What it declares"
      action={action}
      className={className}
      contentClassName="flex-1"
    >
      {read.state === "valid" ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Produces</dt>
          <dd className="text-text-2">
            {read.manifest.produces
              ? `${SKILL_OUTPUT_LABELS[read.manifest.produces.type]} · "${read.manifest.produces.label}"`
              : "Not declared"}
          </dd>
          <dt className="text-muted-foreground">Stages</dt>
          <dd className="text-text-2">
            {read.manifest.stages?.length
              ? read.manifest.stages.map((stage) => PROGRESS_STEP_LABELS[stage]).join(", ")
              : "None"}
          </dd>
          <dt className="text-muted-foreground">Tools</dt>
          <dd className={cn("text-text-2", read.manifest.tools?.length && "font-mono text-xs")}>
            {read.manifest.tools?.length ? read.manifest.tools.map(toolLabel).join(" · ") : "None"}
          </dd>
          <dt className="text-muted-foreground">Inputs</dt>
          <dd className="text-text-2">
            {read.manifest.inputs?.length ? read.manifest.inputs.join("; ") : "None"}
          </dd>
          <dt className="text-muted-foreground">Scope</dt>
          <dd className="text-text-2">Global once published</dd>
        </dl>
      ) : (
        <p className="text-muted-foreground text-sm">
          {read.state === "missing"
            ? "There is no skill.json."
            : `skill.json does not read yet. ${read.message}`}
        </p>
      )}
    </SectionCard>
  );
}
