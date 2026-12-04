import type { Message } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";
import { devicesQueryOptions, summarizeStudio } from "@/features/devices/queries";
import {
  projectQueryOptions,
  runDetailQueryOptions,
  storeRun,
} from "@/features/studio-projects/queries";
import { ProjectRunRow } from "@/features/studio-projects/RunRow";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";
import { useLiveEvent } from "@/lib/live";

/** A tool run a chat turn started, as its message names it. */
export interface RunRef {
  runId: string;
  studioProjectId: string | null;
}

/**
 * The runs a message started: blocks of type `studio.run` (`{ runId, studioProjectId }`), or a
 * `studio.run_tool` tool call or result block that carries the run's id (`runId`, or `run.id`).
 */
export function runRefs(message: Pick<Message, "content">): RunRef[] {
  const refs: RunRef[] = [];
  for (const block of message.content.blocks ?? []) {
    const fields = block as Record<string, unknown>;
    const isRun =
      block.type === "studio.run" ||
      fields.tool === "studio.run_tool" ||
      fields.name === "studio.run_tool";
    if (!isRun) continue;
    const run = fields.run as Record<string, unknown> | undefined;
    const runId = typeof fields.runId === "string" ? fields.runId : run?.id;
    if (typeof runId !== "string" || refs.some((ref) => ref.runId === runId)) continue;
    const projectId = fields.studioProjectId ?? run?.studioProjectId;
    refs.push({ runId, studioProjectId: typeof projectId === "string" ? projectId : null });
  }
  return refs;
}

/**
 * A tool run in the chat thread: the same row as in the project's Sources card, kept live by
 * `studio.run.updated`, with a link to the project.
 */
export function RunCard({ runId }: { runId: string }) {
  const queryClient = useQueryClient();
  const workspace = useOptionalWorkspaceParam();
  const query = useQuery(runDetailQueryOptions(runId));
  const run = query.data?.run;
  const project = useQuery({
    ...projectQueryOptions(run?.studioProjectId ?? ""),
    enabled: run !== undefined,
  });
  const devices = useQuery(devicesQueryOptions());
  const agentOnline = devices.data ? summarizeStudio(devices.data).state === "online" : true;
  useLiveEvent("studio.run.updated", ({ payload }) => {
    if (payload.run.id === runId) storeRun(queryClient, payload.run);
  });

  if (query.isError) {
    return (
      <p className="rounded-lg bg-card px-3 py-2 text-small text-muted-foreground ring-1 ring-border">
        A tool run that can no longer be read.
      </p>
    );
  }

  return (
    <section
      aria-label="Tool run"
      data-slot="run-card"
      className="flex min-h-20 flex-col gap-1.5 rounded-lg bg-card px-3 py-2 ring-1 ring-border"
    >
      <div className="flex min-h-6 items-center gap-2 text-small text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {project.data ? project.data.project.title : run ? "Project" : null}
        </span>
        {run && workspace ? (
          <Link
            to="/w/$workspace/studio/projects/$projectId"
            params={{ workspace, projectId: run.studioProjectId }}
            className="inline-flex shrink-0 items-center gap-1 rounded-sm text-foreground underline decoration-border underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open project
            <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
          </Link>
        ) : null}
      </div>
      {run ? (
        <ol className="pl-2">
          <ProjectRunRow run={run} agentOnline={agentOnline} readOnly={false} />
        </ol>
      ) : (
        <Skeleton aria-hidden="true" className="h-6 w-2/3" />
      )}
    </section>
  );
}
