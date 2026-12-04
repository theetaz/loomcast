import {
  CreateSkillDraftRequestSchema,
  ListSkillDraftsQuerySchema,
  PublishSkillDraftRequestSchema,
  ReviseSkillDraftRequestSchema,
  routes,
  UpdateSkillDraftRequestSchema,
} from "@loomcast/contracts";
import { type Context, Hono } from "hono";
import type { ModuleDeps } from "../../deps";
import { validationFailed } from "../../lib/errors";
import { idParam, issueDetails, readJson } from "../../lib/http";
import type { AppEnv } from "../../types";
import { serviceFor } from "../content/support";
import { skillsServiceFor } from "../skills";
import { studioServiceFor } from "../studio";
import { userStudioActor } from "../studio/actor";
import { createSkillDraftsService, draftNotFound, type SkillDraftsService } from "./service";

export { checkDraft, sourceMatches } from "./checks";
export {
  type CreatedDraft,
  createSkillDraftsService,
  type DraftRunOrigin,
  draftNotFound,
  type SaveDraftInput,
  SKILL_AUTHOR,
  type SkillDraftsService,
  type SkillDraftsServiceDeps,
  toSkillDraftSummary,
  toSkillDrafts,
  type UpdateDraftInput,
} from "./service";

/** The app's skill drafts service (one per deps object), for the REST routes and MCP tools. */
export function skillDraftsServiceFor(deps: ModuleDeps): SkillDraftsService {
  return serviceFor(deps, "skill-drafts", () =>
    createSkillDraftsService({
      ...deps,
      runs: studioServiceFor(deps).runs,
      skills: skillsServiceFor(deps),
    }),
  );
}

function readQuery(c: Context<AppEnv>) {
  const parsed = ListSkillDraftsQuerySchema.safeParse(c.req.query());
  if (!parsed.success) throw validationFailed(issueDetails(parsed.error));
  return parsed.data;
}

/** Skill drafts: drafted from a project, edited and checked in the app. */
export function register(app: Hono<AppEnv>, deps: ModuleDeps): Hono<AppEnv> {
  const drafts = skillDraftsServiceFor(deps);
  const router = new Hono<AppEnv>();

  router.get(routes["skillDrafts.list"].path, async (c) => {
    userStudioActor(c);
    return c.json({ items: await drafts.list(idParam(c, "workspaceId"), readQuery(c)) }, 200);
  });

  router.post(routes["skillDrafts.create"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, CreateSkillDraftRequestSchema);
    const { draft } = await drafts.create(idParam(c, "workspaceId"), input, actor);
    return c.json(draft, 201);
  });

  router.get(routes["skillDrafts.checks"].path, async (c) => {
    userStudioActor(c);
    return c.json(await drafts.checks(idParam(c)), 200);
  });

  router.post(routes["skillDrafts.revise"].path, async (c) => {
    const actor = userStudioActor(c);
    const { instruction } = await readJson(c, ReviseSkillDraftRequestSchema);
    const { draft } = await drafts.revise(idParam(c), instruction, actor);
    return c.json(draft, 200);
  });

  router.post(routes["skillDrafts.publish"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, PublishSkillDraftRequestSchema);
    return c.json(await drafts.publish(idParam(c), input, actor), 200);
  });

  router.get(routes["skillDrafts.get"].path, async (c) => {
    userStudioActor(c);
    const draft = await drafts.get(idParam(c));
    if (draft === null) throw draftNotFound();
    return c.json(draft, 200);
  });

  router.patch(routes["skillDrafts.update"].path, async (c) => {
    const actor = userStudioActor(c);
    const input = await readJson(c, UpdateSkillDraftRequestSchema);
    return c.json(await drafts.update(idParam(c), input, actor), 200);
  });

  router.delete(routes["skillDrafts.delete"].path, async (c) => {
    await drafts.discard(idParam(c), userStudioActor(c));
    return c.body(null, 204);
  });

  app.route("/", router);
  return router;
}
