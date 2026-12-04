import { mkdir, rm } from "node:fs/promises";
import type { StudioRunSkillPayload, StudioRunSkillResult } from "@loomcast/contracts";
import { type Handler, type JobContext, JobFailure } from "../handlers";
import { stageBrief, stagePrompt } from "../producer/prompts/stage";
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
 * 3. A producer session runs there with the skill loaded. Its tools: Read, Glob and Grep inside
 *    that folder, and the platform's `studio.get_project`, `studio.get_artifact`,
 *    `studio.add_artifact` (text, its own project and run), `studio.add_note`, `kb.search`,
 *    `kb.get` and the read-only research tools.
 * 4. What the session saved is read back from the run (`studio.get_run`). A stage run that saved
 *    nothing fails as `output_missing`. The context folder is removed afterwards.
 */
export function studioRunSkillHandler(options: StudioRunSkillOptions): Handler<"studio.run_skill"> {
  return async (ctx): Promise<StudioRunSkillResult> => {
    const payload = parsePayload(ctx);
    if (payload.purpose !== "stage" || payload.stage === undefined) {
      // Draft runs (`purpose: "skill_draft"`) are not taken yet.
      throw new JobFailure("invalid_payload", "This studio agent runs stage skills only");
    }
    const stage = payload.stage;
    ctx.emit("status", { state: "starting" });
    const workspace = await ensureWorkspaceWorkspace(options.workspaceRoot, payload.workspaceId);
    const dir = contextDirFor(workspace.dir, payload.studioProjectId, payload.runId);
    try {
      const { skills, entries } = await withPlatformFailures(ctx, options, async (platform) => {
        const skills = await ensureSkill(ctx, options, platform, payload.skill);
        ctx.emit("status", { state: "context", message: "Reading the chosen artifacts" });
        const entries = await materialiseArtifacts(ctx, platform, {
          dir,
          studioProjectId: payload.studioProjectId,
          artifactIds: payload.contextArtifactIds,
          ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
          ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
        });
        return { skills, entries };
      });

      ctx.emit("status", { state: "writing", message: `${payload.skill.name} is writing` });
      const events = new SessionEvents(ctx);
      const brief = {
        studioProjectId: payload.studioProjectId,
        runId: payload.runId,
        skill: payload.skill,
      };
      const session = await options.runtime.run({
        prompt: stagePrompt({
          stage,
          ...(payload.instruction === undefined ? {} : { instruction: payload.instruction }),
          hasContext: entries.length > 0,
        }),
        cwd: dir,
        signal: ctx.signal,
        jobType: "studio.run_skill",
        mcp: ctx.credentials.mcp,
        brief: stageBrief({ ...brief, stage }),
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
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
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
