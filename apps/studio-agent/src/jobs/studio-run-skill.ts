import { mkdir, rm } from "node:fs/promises";
import {
  SKILL_MANIFEST_PATH,
  type SkillDraft,
  type StudioRunSkillPayload,
  type StudioRunSkillResult,
} from "@loomcast/contracts";
import { type Handler, type JobContext, JobFailure } from "../handlers";
import { skillAuthorBrief, skillAuthorPrompt } from "../producer/prompts/skill-author";
import { type ContextEntry, stageBrief, stagePrompt } from "../producer/prompts/stage";
import type { ProducerRuntime } from "../producer/runtime";
import { SdkProducerRuntime } from "../producer/sdk-runtime";
import { ensureWorkspaceWorkspace } from "../producer/workspace";
import {
  type FetchLike,
  parsePayload,
  type Sleep,
  toJobFailure,
  withPlatform,
} from "../production/context";
import {
  mcpPlatformConnector,
  type PlatformClient,
  type PlatformConnector,
} from "../production/platform";
import { contextDirFor, materialiseArtifacts } from "../production/project-context";
import {
  installSkill,
  loadSkillPack,
  readSyncManifest,
  recordSynced,
  type SkillPackEntry,
  SkillSyncError,
  skillsRoot,
} from "../production/skills";
import type { HandlerDeps } from "./index";
import { SessionEvents, truncate } from "./kb-analyze-reference";

export interface StudioRunSkillOptions {
  readonly runtime: ProducerRuntime;
  /** `~/Loomcast`: workspaces and synced skills live below it. */
  readonly workspaceRoot: string;
  readonly connect: PlatformConnector;
  readonly fetch?: FetchLike;
  readonly sleep?: Sleep;
  readonly now?: () => Date;
}

/** The `studio.run_skill` handler of a running agent. */
export function createStudioRunSkillHandler(deps: HandlerDeps): Handler<"studio.run_skill"> {
  return studioRunSkillHandler({
    runtime: new SdkProducerRuntime({ protectedDirs: [deps.paths.home], log: deps.log }),
    workspaceRoot: deps.config.workspaceRoot,
    connect: mcpPlatformConnector(),
  });
}

/**
 * `studio.run_skill`: runs one published skill on a project's artifacts in a producer session.
 *
 * 1. The skill version the server resolved must be synced on this Mac; if it is not, it is pulled
 *    (`skill.pull`) and installed first. Another version never stands in.
 * 2. The named artifacts, and only those, are written into
 *    `<workspace>/studio/<studioProjectId>/context/<runId>/` with `CONTEXT.md` (each must belong
 *    to the project; third-party text inside `<untrusted_artifact_text>` frames).
 * 3. A producer session runs there with the skill loaded, reading only that folder.
 *    - `stage`: it may call `studio.get_project`, `studio.get_artifact`, `studio.add_artifact`
 *      (text, its own project and run), `studio.add_note`, `kb.search`, `kb.get` and the
 *      read-only research tools. What it saved is read back from the run (`studio.get_run`); a
 *      run that saved nothing fails as `output_missing`.
 *    - `skill_draft`: the session gets `skill.get_draft` and `skill.save_draft` for its own
 *      draft only, instead of the project writes. The draft must have been saved during the run,
 *      with `SKILL.md` and `skill.json`, or the run fails as `output_missing`.
 * 4. The context folder is removed afterwards.
 */
export function studioRunSkillHandler(options: StudioRunSkillOptions): Handler<"studio.run_skill"> {
  return async (ctx): Promise<StudioRunSkillResult> => {
    const payload = parsePayload(ctx);
    ctx.emit("status", { state: "starting" });
    const workspace = await ensureWorkspaceWorkspace(options.workspaceRoot, payload.workspaceId);
    const dir = contextDirFor(workspace.dir, payload.studioProjectId, payload.runId);
    try {
      const prepared = await withPlatformFailures(ctx, options, async (platform) => {
        const draft =
          payload.draftId === undefined
            ? undefined
            : await ownDraft(platform, payload, payload.draftId);
        const skills = await ensureSkill(ctx, options, platform, payload.skill);
        ctx.emit("status", { state: "context", message: "Reading the chosen artifacts" });
        const entries = await materialiseArtifacts(ctx, platform, {
          dir,
          studioProjectId: payload.studioProjectId,
          artifactIds: payload.contextArtifactIds,
          ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
          ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
        });
        return { draft, skills, entries };
      });
      const run = { ctx, options, payload, dir, ...prepared };
      return prepared.draft === undefined
        ? await runStage(run)
        : await runDraft(run, prepared.draft);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

interface PreparedRun {
  readonly ctx: JobContext<"studio.run_skill">;
  readonly options: StudioRunSkillOptions;
  readonly payload: StudioRunSkillPayload;
  readonly dir: string;
  readonly skills: SkillPackEntry[];
  readonly entries: readonly ContextEntry[];
}

const instructionOf = (payload: StudioRunSkillPayload) =>
  payload.instruction === undefined ? {} : { instruction: payload.instruction };

/** A stage run: the skill writes the stage's output into the project. */
async function runStage(run: PreparedRun): Promise<StudioRunSkillResult> {
  const { ctx, options, payload, skills, entries } = run;
  const stage = payload.stage;
  if (stage === undefined) {
    throw new JobFailure("invalid_payload", "A stage run names its stage");
  }
  ctx.emit("status", { state: "writing", message: `${payload.skill.name} is writing` });
  const events = new SessionEvents(ctx);
  const session = await options.runtime.run({
    prompt: stagePrompt({ stage, ...instructionOf(payload), hasContext: entries.length > 0 }),
    cwd: run.dir,
    signal: ctx.signal,
    jobType: "studio.run_skill",
    mcp: ctx.credentials.mcp,
    brief: stageBrief({
      studioProjectId: payload.studioProjectId,
      runId: payload.runId,
      skill: payload.skill,
      stage,
    }),
    skills,
    mcpScope: { studioProjectId: payload.studioProjectId, runId: payload.runId },
    onEvent: (event) => events.emit(event),
    onDelta: () => {},
  });

  ctx.emit("status", { state: "collecting" });
  const saved = await withPlatformFailures(ctx, options, (platform) =>
    savedArtifacts(platform, payload),
  );
  if (saved.length === 0) {
    throw new JobFailure(
      "output_missing",
      `${payload.skill.name} finished without saving anything to the project`,
    );
  }
  ctx.log.info("skill run finished", { skill: payload.skill.name, turns: session.numTurns });
  return {
    summary: truncate(
      `${payload.skill.name} v${payload.skill.version} saved ${saved.length} artifact${saved.length === 1 ? "" : "s"} for the ${stage} stage.`,
      2_000,
    ),
    data: {
      purpose: payload.purpose,
      stage,
      skill: { name: payload.skill.name, version: payload.skill.version },
      artifacts: saved.length,
      contextArtifacts: entries.length,
      turns: session.numTurns,
    },
    artifactIds: saved.slice(0, 200),
  };
}

/** A draft run: the author skill saves the draft's files with `skill.save_draft`. */
async function runDraft(run: PreparedRun, before: SkillDraft): Promise<StudioRunSkillResult> {
  const { ctx, options, payload, skills, entries } = run;
  const revision = before.files.length > 0;
  ctx.emit("status", {
    state: "drafting",
    message: `${revision ? "Revising" : "Drafting"} ${before.name}`,
  });
  const events = new SessionEvents(ctx);
  const session = await options.runtime.run({
    prompt: skillAuthorPrompt({
      revision,
      ...instructionOf(payload),
      hasContext: entries.length > 0,
    }),
    cwd: run.dir,
    signal: ctx.signal,
    jobType: "studio.skill_draft",
    mcp: ctx.credentials.mcp,
    brief: skillAuthorBrief({
      studioProjectId: payload.studioProjectId,
      runId: payload.runId,
      draftId: before.id,
      draftName: before.name,
      skill: payload.skill,
    }),
    skills,
    mcpScope: {
      studioProjectId: payload.studioProjectId,
      runId: payload.runId,
      draftId: before.id,
    },
    onEvent: (event) => events.emit(event),
    onDelta: () => {},
  });

  ctx.emit("status", { state: "collecting" });
  const after = await withPlatformFailures(ctx, options, (platform) =>
    platform.getSkillDraft({ draftId: before.id }),
  );
  const paths = new Set(after.draft.files.map((file) => file.path));
  if (
    after.draft.updatedAt === before.updatedAt ||
    !paths.has("SKILL.md") ||
    !paths.has(SKILL_MANIFEST_PATH)
  ) {
    throw new JobFailure(
      "output_missing",
      `${payload.skill.name} finished without saving the draft's SKILL.md and skill.json`,
    );
  }
  const count = (level: string) => after.checks.filter((check) => check.level === level).length;
  ctx.log.info("skill draft saved", { files: paths.size, turns: session.numTurns });
  return {
    summary: truncate(
      `${revision ? "Revised" : "Drafted"} the skill ${after.draft.name}: ${paths.size} file${paths.size === 1 ? "" : "s"}, ${count("warning")} warning${count("warning") === 1 ? "" : "s"}, ${count("error")} error${count("error") === 1 ? "" : "s"}.`,
      2_000,
    ),
    data: {
      purpose: payload.purpose,
      skill: { name: payload.skill.name, version: payload.skill.version },
      draftId: before.id,
      draftName: after.draft.name,
      files: paths.size,
      checks: { errors: count("error"), warnings: count("warning") },
      canPublish: after.canPublish,
      contextArtifacts: entries.length,
      turns: session.numTurns,
    },
    artifactIds: [],
  };
}

/** The run's draft, checked to be of this workspace and project. */
async function ownDraft(
  platform: PlatformClient,
  payload: StudioRunSkillPayload,
  draftId: string,
): Promise<SkillDraft> {
  const { draft } = await platform.getSkillDraft({ draftId });
  if (
    draft.id !== draftId ||
    draft.workspaceId !== payload.workspaceId ||
    (draft.studioProjectId !== null && draft.studioProjectId !== payload.studioProjectId)
  ) {
    throw new JobFailure("invalid_payload", "The draft is not this project's");
  }
  return draft;
}

/** Runs `work` with the job token's platform client; platform errors become job errors. */
async function withPlatformFailures<T>(
  ctx: JobContext<"studio.run_skill">,
  options: StudioRunSkillOptions,
  work: (platform: PlatformClient) => Promise<T>,
): Promise<T> {
  try {
    return await withPlatform(ctx, options.connect, work);
  } catch (error) {
    if (error instanceof SkillSyncError) {
      throw new JobFailure("skill_invalid", error.message, false);
    }
    throw toJobFailure(error, "skill_run_failed");
  }
}

/** The ids of the artifacts the run saved, in order. */
async function savedArtifacts(
  platform: PlatformClient,
  payload: StudioRunSkillPayload,
): Promise<string[]> {
  const { artifacts } = await platform.getStudioRun({ runId: payload.runId });
  return artifacts
    .filter(
      (artifact) =>
        artifact.runId === payload.runId && artifact.studioProjectId === payload.studioProjectId,
    )
    .map((artifact) => artifact.id);
}

/**
 * The skill pack of exactly the version the server resolved: synced already, or pulled and
 * installed now. Fails as `skill_unavailable` when the registry no longer has that version.
 */
export async function ensureSkill(
  ctx: JobContext<"studio.run_skill">,
  options: Pick<StudioRunSkillOptions, "workspaceRoot" | "now">,
  platform: PlatformClient,
  ref: { readonly name: string; readonly version: number },
): Promise<SkillPackEntry[]> {
  const root = skillsRoot(options.workspaceRoot);
  let manifest = await readSyncManifest(root);
  if (manifest.skills[ref.name]?.version !== ref.version) {
    ctx.emit("status", { state: "syncing skill", message: `${ref.name} v${ref.version}` });
    const { skills } = await platform.pullSkills({ name: ref.name });
    const skill = skills.find((candidate) => candidate.name === ref.name);
    if (skill === undefined || skill.version !== ref.version) {
      throw new JobFailure(
        "skill_unavailable",
        skill === undefined
          ? `No published skill is named ${ref.name}`
          : `${ref.name} v${ref.version} is not the published version (v${skill.version}); run it again`,
      );
    }
    await mkdir(root, { recursive: true });
    await installSkill(root, skill, manifest);
    manifest = await recordSynced(root, manifest, skill, (options.now ?? (() => new Date()))());
  }
  const pack = await loadSkillPack([ref.name], {
    skillsRoot: root,
    // A run needs the exact version; a bundled copy has none.
    bundled: async () => [],
    warn: (message, fields) => ctx.log.warn(message, fields),
  });
  if (pack.length === 0 || pack[0]?.version !== ref.version) {
    throw new JobFailure(
      "skill_unavailable",
      `${ref.name} v${ref.version} is not usable on this Mac`,
    );
  }
  return pack;
}
