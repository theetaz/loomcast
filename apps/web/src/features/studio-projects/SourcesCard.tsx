import {
  isStudioSourceUrl,
  REFERENCE_URL_MAX_LENGTH,
  type RunnableTool,
  STUDIO_LIMITS,
  type StudioProjectDetail,
  type StudioSource,
  toolRegistry,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Input } from "@loomcast/ui/components/input";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { cn } from "@loomcast/ui/lib/cn";
import { useMutation } from "@tanstack/react-query";
import { LinkIcon, UploadIcon } from "lucide-react";
import { type DragEvent, type ReactNode, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { StudioMacsStrip } from "@/features/devices/StudioMacsStrip";
import { api, errorMessage } from "@/lib/api";
import { SOURCE_LINK_RULE } from "./NewProjectDialog";
import { useAddSource, useRemoveSource, useStartRun } from "./queries";
import { RunToolDialog } from "./RunToolDialog";
import { orderSourceRuns } from "./review";
import { SourceRow } from "./SourceRow";
import { SourceActionsContext } from "./source-actions";
import {
  checkSourceFile,
  SOURCE_FILE_ACCEPT,
  type StudioUploadProgress,
  uploadProgressText,
  uploadSourceFile,
} from "./upload";

export interface SourcesCardProps {
  detail: StudioProjectDetail;
  readOnly: boolean;
  /** Draws one run under its source. */
  renderRun: (run: StudioProjectDetail["runs"][number]) => ReactNode;
}

/**
 * What the project starts from: post links and uploaded files, each with the tools that run on it
 * and its runs, newest first. A link is added inline; a file through Upload or by dropping it on
 * the card. The footer is the Studio Macs strip: which Mac runs what, and what waits.
 */
export function SourcesCard({ detail, readOnly, renderRun }: SourcesCardProps) {
  const { project, sources, runs } = detail;
  const id = useId();
  const addSource = useAddSource(project.id);
  const removeSource = useRemoveSource(project.id);
  const startRun = useStartRun(project.id);
  const fileRef = useRef<HTMLInputElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const [addingLink, setAddingLink] = useState(false);
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [upload, setUpload] = useState<StudioUploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<{ file: File; message: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [options, setOptions] = useState<{ tool: RunnableTool; sourceId: string } | null>(null);
  const [starting, setStarting] = useState<{ tool: RunnableTool; sourceId: string } | null>(null);
  const full = sources.length >= STUDIO_LIMITS.sourcesPerProject;
  const sourceActions = useMemo(() => ({ pickFile: () => fileRef.current?.click() }), []);
  const sourceIds = new Set(sources.map((source) => source.id));
  // Runs on the project itself, or on a source that was removed. A skill run shows where its
  // stage's text does (the Script card, the Pipeline tab) instead.
  const loose = runs.filter(
    (entry) =>
      entry.kind !== "skill" && (entry.sourceId === null || !sourceIds.has(entry.sourceId)),
  );

  const saveToKnowledge = useMutation({
    mutationFn: (source: StudioSource) =>
      api.request("kb.create", {
        params: { workspaceId: project.workspaceId },
        body: {
          kind: "reference",
          url: source.url ?? "",
          ...(source.facts.handle ? { author: source.facts.handle } : {}),
        },
      }),
    onSuccess: () => toast.success("Saved to Knowledge as a reference"),
    onError: (error) => toast.error(errorMessage(error, "Couldn't save it to Knowledge.")),
  });

  const submitLink = () => {
    const url = link.trim();
    if (!isStudioSourceUrl(url)) {
      setLinkError(SOURCE_LINK_RULE);
      linkRef.current?.focus();
      return;
    }
    addSource.mutate(
      { url },
      {
        onSuccess: () => {
          setLink("");
          setLinkError(null);
          setAddingLink(false);
        },
        onError: (error) => setLinkError(errorMessage(error)),
      },
    );
  };

  const uploadFile = async (file: File) => {
    const problem = checkSourceFile(file);
    if (problem) {
      setUploadError({ file, message: problem });
      return;
    }
    setUploadError(null);
    try {
      setUpload({ stage: "checksum", share: 0 });
      const asset = await uploadSourceFile(file, project.workspaceId, { onProgress: setUpload });
      await addSource.mutateAsync({
        assetId: asset.id,
        title: file.name.slice(0, STUDIO_LIMITS.sourceTitle),
      });
    } catch (error) {
      setUploadError({ file, message: errorMessage(error, "Try again.") });
    } finally {
      setUpload(null);
    }
  };

  const run = (tool: RunnableTool, sourceId: string) => {
    setStarting({ tool, sourceId });
    startRun.mutate(
      {
        tool,
        sourceId,
        clientRequestId: crypto.randomUUID(),
        // Every analysis asked for in the app is checked by eye afterwards (decision 13).
        ...(tool === "cm.analyze" ? { followUps: ["review" as const] } : {}),
      },
      {
        onSuccess: ({ reused }) => {
          if (reused) {
            toast.info(`${toolRegistry[tool].label} is already queued or running on this source.`);
          }
        },
        onError: (error) =>
          toast.error(errorMessage(error, `Couldn't start ${toolRegistry[tool].label}.`)),
        onSettled: () => setStarting(null),
      },
    );
  };

  const canDrop = !readOnly && !full && upload === null;
  const dropProps = canDrop
    ? {
        onDragOver: (event: DragEvent) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDragging(true);
        },
        onDragLeave: () => setDragging(false),
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (file) void uploadFile(file);
        },
      }
    : {};

  const status = uploadError
    ? `Upload failed. ${uploadError.message}`
    : upload
      ? uploadProgressText(upload)
      : null;

  return (
    <SectionCard
      title="Sources"
      flush
      note={sources.length > 0 ? <span className="tabular-nums">{sources.length}</span> : null}
      className={cn(dragging && "ring-2 ring-ring")}
      action={
        readOnly ? null : (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={full}
              aria-expanded={addingLink}
              onClick={() => {
                setAddingLink((open) => !open);
                setLinkError(null);
                queueMicrotask(() => linkRef.current?.focus());
              }}
            >
              <LinkIcon aria-hidden="true" />
              Link
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={full || upload !== null}
              onClick={() => fileRef.current?.click()}
            >
              <UploadIcon aria-hidden="true" />
              Upload
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept={SOURCE_FILE_ACCEPT}
              aria-label="Upload a source file"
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
      {...dropProps}
    >
      {addingLink ? (
        <form
          noValidate
          className="flex flex-col gap-1.5 px-(--card-pad) pb-3"
          onSubmit={(event) => {
            event.preventDefault();
            submitLink();
          }}
        >
          <div className="flex gap-2">
            <label htmlFor={`${id}-link`} className="sr-only">
              Post link
            </label>
            <Input
              ref={linkRef}
              id={`${id}-link`}
              type="url"
              inputMode="url"
              value={link}
              autoComplete="off"
              maxLength={REFERENCE_URL_MAX_LENGTH}
              placeholder="https://www.instagram.com/reel/…"
              aria-invalid={linkError ? true : undefined}
              aria-describedby={`${id}-link-note`}
              onChange={(event) => {
                setLink(event.target.value);
                if (linkError) setLinkError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setAddingLink(false);
                }
              }}
            />
            <Button type="submit" disabled={addSource.isPending}>
              <ButtonLabel labels={["Add", "Adding…"]}>
                {addSource.isPending ? "Adding…" : "Add"}
              </ButtonLabel>
            </Button>
          </div>
          <p
            id={`${id}-link-note`}
            role={linkError ? "alert" : undefined}
            className={cn("text-small", linkError ? "text-destructive" : "text-muted-foreground")}
          >
            {linkError ?? "One public post link. Nothing runs until you start a tool."}
          </p>
        </form>
      ) : null}

      {status ? (
        <div
          role={uploadError ? "alert" : "status"}
          className={cn(
            "flex min-h-8 items-center gap-2 px-(--card-pad) pb-2 text-small tabular-nums",
            uploadError ? "text-destructive" : "text-muted-foreground",
          )}
        >
          <span className="flex-1">{status}</span>
          {uploadError ? (
            <Button size="xs" variant="outline" onClick={() => void uploadFile(uploadError.file)}>
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}

      <SourceActionsContext.Provider value={readOnly || full ? null : sourceActions}>
        {sources.length === 0 ? (
          <p className="px-(--card-pad) pb-(--card-pad) text-muted-foreground text-sm">
            {readOnly
              ? "No sources."
              : "Add a post link or upload a video to analyse it. You can also drop a file here."}
          </p>
        ) : (
          <ul aria-label="Sources" className="flex flex-col">
            {sources.map((source) => {
              const sourceRuns = orderSourceRuns(
                runs.filter((entry) => entry.sourceId === source.id),
              );
              return (
                <SourceRow
                  key={source.id}
                  source={source}
                  runs={sourceRuns}
                  readOnly={readOnly}
                  starting={starting?.sourceId === source.id ? starting.tool : null}
                  onRun={(tool) => run(tool, source.id)}
                  onRunWithOptions={(tool) => setOptions({ tool, sourceId: source.id })}
                  onRemove={() =>
                    removeSource.mutate(source.id, {
                      onError: (error) => toast.error(errorMessage(error)),
                    })
                  }
                  onSaveToKnowledge={() => saveToKnowledge.mutate(source)}
                >
                  {sourceRuns.map(renderRun)}
                </SourceRow>
              );
            })}
            {loose.length > 0 ? (
              <li
                aria-label="Runs without a source"
                className="flex flex-col gap-2 px-(--card-pad) py-3"
              >
                <p className="text-small text-muted-foreground">Runs without a source</p>
                <ol className="ml-1 flex flex-col gap-1 border-border border-l pl-3">
                  {loose.map(renderRun)}
                </ol>
              </li>
            ) : null}
          </ul>
        )}
      </SourceActionsContext.Provider>

      <StudioMacsStrip className="border-divider border-t px-(--card-pad)" />

      {options ? (
        <RunToolDialog
          workspaceId={project.workspaceId}
          projectId={project.id}
          sourceId={options.sourceId}
          tool={options.tool}
          open
          onOpenChange={(open) => {
            if (!open) setOptions(null);
          }}
        />
      ) : null}
    </SectionCard>
  );
}
