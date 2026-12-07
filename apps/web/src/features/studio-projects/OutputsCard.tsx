import type { StudioArtifact, StudioRun, StudioSource } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { cn } from "@loomcast/ui/lib/cn";
import { useNavigate } from "@tanstack/react-router";
import {
  CircleCheckIcon,
  LibraryBigIcon,
  LinkIcon,
  LoaderCircleIcon,
  PinIcon,
  PinOffIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";
import { errorMessage } from "@/lib/api";
import { ArtifactViewer, DownloadArtifact } from "./ArtifactViewer";
import { ModelChip } from "./ModelChip";
import { useReviewRun, useUpdateArtifact } from "./queries";
import { canCheckByEye, checkedState, isAnalysis, newSkillDraftHref } from "./review";
import { runLabel } from "./run-words";
import { canSendToLibrary, SendToLibraryDialog } from "./SendToLibraryDialog";
import { useProjectSelection } from "./selection";

/** Said over an analysis nobody checked by eye (`data.reviewed === false`). */
export const UNCHECKED_LINE =
  "Not checked by eye yet. Filmed shots on downloaded reels often read as AI.";

/** A run's artifacts in chips: one per artifact, or one per role when a role has several. */
export function artifactGroups(artifacts: readonly StudioArtifact[]) {
  const groups = new Map<string, StudioArtifact[]>();
  for (const artifact of artifacts) {
    const group = groups.get(artifact.role);
    if (group) group.push(artifact);
    else groups.set(artifact.role, [artifact]);
  }
  return [...groups.entries()].map(([role, members]) => {
    const first = members[0] as StudioArtifact;
    const word = role.split(".").pop() ?? role;
    const label =
      members.length > 1
        ? `${word.charAt(0).toUpperCase()}${word.slice(1)} ${members.length}`
        : first.title;
    return { role, label, first, members };
  });
}

/** The chips of a finished run's outputs, under its row; a chip opens it in the Outputs card. */
export function RunChips({ artifacts }: { artifacts: readonly StudioArtifact[] }) {
  const selection = useProjectSelection();
  if (artifacts.length === 0) return null;
  return (
    <ul aria-label="Outputs" className="flex flex-wrap gap-1.5 pl-5">
      {artifactGroups(artifacts).map((group) => (
        <li key={group.role}>
          <button
            type="button"
            onClick={() => selection.selectArtifact(group.first)}
            className="h-6 rounded-md bg-secondary px-2 text-small text-text-2 tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {group.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The outputs of the selected run (the newest that succeeded, until another is chosen): chips to
 * pick one, then the viewer with Pin, Copy link and Download. `actions` adds buttons per
 * artifact, such as Comment.
 */
export function OutputsCard({
  sources,
  runs = [],
  readOnly,
  actions,
}: {
  sources: readonly StudioSource[];
  /** The project's runs, to tell whether an analysis was checked by eye. */
  runs?: readonly StudioRun[];
  readOnly: boolean;
  actions?: (artifact: StudioArtifact) => ReactNode;
}) {
  const { run, artifacts, artifact, selectArtifact } = useProjectSelection();
  const review = useReviewRun();
  const navigate = useNavigate();
  const workspace = useOptionalWorkspaceParam();
  const checked = run ? checkedState(run, runs) : { state: "none" as const };
  // An analysis (or its review) can become a skill: Skills > Drafts takes it from here.
  const analysis = run && (isAnalysis(run) || run.kind === "review") ? run : null;
  const source = run?.sourceId ? sources.find((entry) => entry.id === run.sourceId) : undefined;
  const images = artifacts.filter((entry) => entry.kind === "image" && entry.asset !== null);

  return (
    <SectionCard
      title="Outputs"
      note={run ? <RunNote run={run} source={source} /> : null}
      contentClassName="flex flex-col gap-3"
    >
      {!run ? (
        <p className="text-muted-foreground text-sm">
          No outputs yet. Run Analyse or Decode on a source to see what it finds.
        </p>
      ) : (
        <>
          {checked.state === "unchecked" ? (
            <div
              data-slot="checked-by-eye"
              className="flex flex-wrap items-start gap-2 rounded-md bg-status-amber/10 px-3 py-2 text-small text-text-2"
            >
              <TriangleAlertIcon
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0 text-status-amber"
              />
              <span className="min-w-0 flex-1">{UNCHECKED_LINE}</span>
              {!readOnly && canCheckByEye(run, runs) ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={review.isPending}
                  onClick={() =>
                    review.mutate(run.id, {
                      onError: (error) => toast.error(errorMessage(error)),
                    })
                  }
                >
                  <ButtonLabel labels={["Check by eye", "Queuing…"]}>
                    {review.isPending ? "Queuing…" : "Check by eye"}
                  </ButtonLabel>
                </Button>
              ) : null}
            </div>
          ) : checked.state === "checked" || checked.state === "checking" ? (
            <p
              data-slot="checked-by-eye"
              className="flex items-start gap-2 rounded-md bg-secondary px-3 py-2 text-small text-text-2 tabular-nums"
            >
              {checked.state === "checked" ? (
                <CircleCheckIcon
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0 text-status-green"
                />
              ) : (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0 text-status-blue motion-safe:animate-spin"
                />
              )}
              {checked.text}
            </p>
          ) : null}
          {analysis && analysis.status === "succeeded" && workspace && !readOnly ? (
            <Button
              size="xs"
              variant="ghost"
              className="self-start"
              onClick={() =>
                void navigate({
                  href: newSkillDraftHref(workspace, analysis.studioProjectId, analysis.id),
                })
              }
            >
              <SparklesIcon aria-hidden="true" />
              Create a skill from this
            </Button>
          ) : null}
          {artifacts.length === 0 ? (
            <p className="text-muted-foreground text-sm">This run kept no outputs.</p>
          ) : null}
          {artifacts.length > 0 ? (
            <ul aria-label="Outputs of the run" className="flex flex-wrap gap-1.5">
              {artifacts.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-pressed={entry.id === artifact?.id}
                    onClick={() => selectArtifact(entry)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-small outline-none ring-1 ring-border focus-visible:ring-2 focus-visible:ring-ring",
                      entry.id === artifact?.id
                        ? "bg-secondary text-foreground"
                        : "text-text-2 hover:text-foreground",
                    )}
                  >
                    {entry.pinned ? (
                      <PinIcon aria-label="Pinned" className="size-3 text-muted-foreground" />
                    ) : null}
                    {entry.title}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {artifact ? (
            <ArtifactPane
              key={artifact.id}
              artifact={artifact}
              images={images}
              readOnly={readOnly}
              {...(actions ? { actions } : {})}
            />
          ) : null}
        </>
      )}
    </SectionCard>
  );
}

function RunNote({ run, source }: { run: StudioRun; source: StudioSource | undefined }) {
  return (
    <span className="truncate">
      <span className="font-mono text-2xs">{runLabel(run)}</span>
      {source ? ` on ${source.title}` : null}
    </span>
  );
}

/**
 * One artifact open: its title with Pin, the caller's `actions` (such as Comment), Send to
 * Library, Copy link and Download, then the viewer. `images` are the images the full-size view
 * steps through.
 */
export function ArtifactPane({
  artifact,
  images = [],
  readOnly,
  actions,
}: {
  artifact: StudioArtifact;
  images?: readonly StudioArtifact[];
  readOnly: boolean;
  actions?: (artifact: StudioArtifact) => ReactNode;
}) {
  const update = useUpdateArtifact();
  const [sending, setSending] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5 border-divider border-b pb-2">
        <h3 className="min-w-0 truncate font-medium text-body">{artifact.title}</h3>
        <ModelChip model={artifact.model} />
        <span aria-hidden="true" className="mr-auto" />
        {readOnly ? null : (
          <Button
            size="xs"
            variant="ghost"
            aria-pressed={artifact.pinned}
            disabled={update.isPending}
            onClick={() =>
              update.mutate(
                { id: artifact.id, body: { pinned: !artifact.pinned } },
                { onError: (error) => toast.error(errorMessage(error)) },
              )
            }
          >
            {artifact.pinned ? <PinOffIcon aria-hidden="true" /> : <PinIcon aria-hidden="true" />}
            {artifact.pinned ? "Unpin" : "Pin"}
          </Button>
        )}
        {actions?.(artifact)}
        {!readOnly && canSendToLibrary(artifact) ? (
          <Button size="xs" variant="ghost" onClick={() => setSending(true)}>
            <LibraryBigIcon aria-hidden="true" />
            Send to Library…
          </Button>
        ) : null}
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            const url = new URL(window.location.href);
            url.search = `?artifact=${artifact.id}`;
            void navigator.clipboard
              ?.writeText(url.toString())
              .then(() => toast.success("Link copied"));
          }}
        >
          <LinkIcon aria-hidden="true" />
          Copy link
        </Button>
        <DownloadArtifact artifact={artifact} />
      </div>
      <ArtifactViewer key={artifact.id} artifact={artifact} images={images} />
      {sending ? (
        <SendToLibraryDialog
          projectId={artifact.studioProjectId}
          artifacts={[artifact]}
          artifactId={artifact.id}
          open
          onOpenChange={(open) => {
            if (!open) setSending(false);
          }}
        />
      ) : null}
    </div>
  );
}
