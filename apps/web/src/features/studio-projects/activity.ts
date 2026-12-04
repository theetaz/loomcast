import {
  type ActorRef,
  PROGRESS_STEP_LABELS,
  type StudioProjectDetail,
  type StudioRun,
} from "@loomcast/contracts";
import { runLabel } from "./run-words";

/** One line of a project's activity feed. */
export interface ActivityEntry {
  id: string;
  at: string;
  /** What happened, such as `cm decode finished: 182 words`. */
  text: string;
  /** Who did it and through what: `Nipun, in Chat`, `Studio Mac`. */
  by: string;
}

const VIA: Record<StudioRun["requestedVia"], string> = {
  ui: "",
  chat: ", in Chat",
  mcp: ", over MCP",
};

function actor(ref: ActorRef): string {
  return ref.label;
}

/**
 * The activity of a project, newest first, read from the rows the page already has: the project
 * created, sources added, runs queued, started and finished, notes and files added, and stages
 * started and done. Who did it is a person, an agent's token name, or the studio Mac that ran a
 * tool (by its name, such as "Mac mini").
 */
export function buildActivity(detail: StudioProjectDetail): ActivityEntry[] {
  const { project, sources, runs, notes, artifacts } = detail;
  const entries: ActivityEntry[] = [];
  const sourceTitle = (id: string | null) =>
    id ? sources.find((source) => source.id === id)?.title : undefined;

  entries.push({
    id: `project:${project.id}`,
    at: project.createdAt,
    text: "Project created",
    by:
      project.createdVia === "mcp"
        ? "over MCP"
        : project.createdVia === "producer"
          ? "in Chat"
          : "in the web app",
  });
  for (const source of sources) {
    entries.push({
      id: `source:${source.id}`,
      at: source.createdAt,
      text: `Source ${source.title} added`,
      by: "",
    });
  }
  for (const run of runs) {
    const command = runLabel(run);
    const on = sourceTitle(run.sourceId);
    const requester = `${actor(run.requestedBy)}${VIA[run.requestedVia]}`;
    // The Mac that ran it, by name, once one took it.
    const runner =
      run.executor === "external" ? actor(run.requestedBy) : (run.device?.name ?? "Studio Mac");
    entries.push({
      id: `run:${run.id}:queued`,
      at: run.createdAt,
      text:
        run.executor === "external"
          ? `${command} recorded`
          : `${command} queued${on ? ` on ${on}` : ""}`,
      by: requester,
    });
    if (run.startedAt && run.executor !== "external") {
      entries.push({
        id: `run:${run.id}:started`,
        at: run.startedAt,
        text: `${command} started${on ? ` on ${on}` : ""}`,
        by: runner,
      });
    }
    if (run.finishedAt) {
      entries.push({
        id: `run:${run.id}:finished`,
        at: run.finishedAt,
        text:
          run.status === "succeeded"
            ? `${command} finished${run.summary ? `: ${run.summary}` : ""}`
            : run.status === "failed"
              ? `${command} failed${run.error ? `: ${run.error.message}` : ""}`
              : `${command} cancelled`,
        by: runner,
      });
    }
  }
  for (const note of notes) {
    entries.push({
      id: `note:${note.id}`,
      at: note.createdAt,
      text: `Note ${note.title ?? "without a title"} added`,
      by: actor(note.author),
    });
  }
  for (const artifact of artifacts) {
    if (artifact.origin !== "upload") continue;
    entries.push({
      id: `file:${artifact.id}`,
      at: artifact.createdAt,
      text: `File ${artifact.title} uploaded`,
      by: actor(artifact.createdBy),
    });
  }
  for (const stage of project.pipeline) {
    const label = PROGRESS_STEP_LABELS[stage.key];
    const by = stage.statusSource === "reported" ? "content-machine" : "";
    if (stage.startedAt) {
      entries.push({
        id: `stage:${stage.key}:started`,
        at: stage.startedAt,
        text: `${label} started`,
        by,
      });
    }
    if (stage.finishedAt && stage.status === "done") {
      entries.push({
        id: `stage:${stage.key}:done`,
        at: stage.finishedAt,
        text: `${label} marked done`,
        by,
      });
    }
  }
  return entries.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}
