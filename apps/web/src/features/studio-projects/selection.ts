import type {
  StudioArtifact,
  StudioCommentTarget,
  StudioProjectDetail,
  StudioRun,
} from "@loomcast/contracts";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";

/** A thing on the project page a comment can be about; `project` has no id. */
export interface StudioTargetRef {
  type: StudioCommentTarget;
  id: string | null;
}

/**
 * The run whose outputs show by default: the newest analysis, review or other tool run that
 * succeeded. A skill run's script shows in the Script card instead.
 */
export function defaultRun(runs: readonly StudioRun[]): StudioRun | null {
  return (
    [...runs]
      .filter((run) => run.status === "succeeded" && run.kind !== "skill")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
  );
}

/** A run's artifacts, pinned first, then in their order within the run. */
export function runArtifacts(
  artifacts: readonly StudioArtifact[],
  runId: string | null,
): StudioArtifact[] {
  if (runId === null) return [];
  return artifacts
    .filter((artifact) => artifact.runId === runId)
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        a.role.localeCompare(b.role) ||
        a.position - b.position,
    );
}

export interface ProjectSelection {
  /** The run whose outputs the Outputs card shows. */
  run: StudioRun | null;
  /** Its artifacts, pinned first. */
  artifacts: StudioArtifact[];
  /** The artifact open in the viewer. */
  artifact: StudioArtifact | null;
  selectRun: (runId: string) => void;
  selectArtifact: (artifact: StudioArtifact) => void;
  /** Moves the viewer to the run's previous (-1) or next (+1) artifact. */
  stepArtifact: (by: -1 | 1) => void;
  /** What a new comment is about; null for the project itself. */
  target: StudioTargetRef | null;
  setTarget: (target: StudioTargetRef | null) => void;
}

/**
 * What is selected on a project's page: the run whose outputs show, the artifact open in the
 * viewer, and what a new comment is about. Selecting a run or an artifact makes it the comment's
 * target too.
 */
export function useProjectSelectionState(
  detail: StudioProjectDetail,
  /** An artifact to open first, such as from a copied link. */
  initialArtifactId?: string,
): ProjectSelection {
  const initial = detail.artifacts.find((entry) => entry.id === initialArtifactId);
  const [runId, setRunId] = useState<string | null>(initial?.runId ?? null);
  const [artifactId, setArtifactId] = useState<string | null>(initial?.id ?? null);
  const [target, setTarget] = useState<StudioTargetRef | null>(null);

  const run = detail.runs.find((entry) => entry.id === runId) ?? defaultRun(detail.runs);
  const artifacts = useMemo(
    () => runArtifacts(detail.artifacts, run?.id ?? null),
    [detail.artifacts, run?.id],
  );
  const artifact = artifacts.find((entry) => entry.id === artifactId) ?? artifacts[0] ?? null;

  return {
    run,
    artifacts,
    artifact,
    selectRun: (id) => {
      setRunId(id);
      setArtifactId(null);
      setTarget({ type: "run", id });
    },
    selectArtifact: (next) => {
      if (next.runId) setRunId(next.runId);
      setArtifactId(next.id);
      setTarget({ type: "artifact", id: next.id });
    },
    stepArtifact: (by) => {
      if (artifacts.length === 0) return;
      const index = artifact ? artifacts.indexOf(artifact) : -1;
      const next = artifacts[Math.min(artifacts.length - 1, Math.max(0, index + by))];
      if (next) {
        setArtifactId(next.id);
        setTarget({ type: "artifact", id: next.id });
      }
    },
    target,
    setTarget,
  };
}

export const ProjectSelectionContext = createContext<ProjectSelection | null>(null);

export function useProjectSelection(): ProjectSelection {
  const selection = useContext(ProjectSelectionContext);
  if (!selection) throw new Error("useProjectSelection needs a ProjectSelectionContext");
  return selection;
}

/** Whether a key event happened while the user was typing, where single keys are text. */
export function isTyping(event: KeyboardEvent): boolean {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * The project page's single-key shortcuts. They are ignored while typing, with a modifier held,
 * or when something else already handled the key (a player's own `[` and `]`, say).
 */
export function useProjectShortcuts(handlers: Partial<Record<string, () => void>>) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event)) return;
      // A dialog or menu on top owns the keyboard.
      if (document.querySelector("[role=dialog][data-state=open], [role=menu]")) return;
      const handler = ref.current[event.key];
      if (!handler) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

/** Moves focus to the previous or next selectable run in the Sources card. */
export function focusRun(by: -1 | 1) {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-run-select]"));
  if (buttons.length === 0) return;
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    index === -1
      ? buttons[by === 1 ? 0 : buttons.length - 1]
      : buttons[Math.min(buttons.length - 1, Math.max(0, index + by))];
  next?.focus();
}
