import { randomUUID } from "node:crypto";
import type { PublishSkillDraftResponse, SkillDraft, SkillFile } from "@loomcast/contracts";
import { apiTokens, jobs, skills, workspaces } from "@loomcast/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { skillDraftsServiceFor } from "../src/modules/skill-drafts";
import type { StudioActor } from "../src/modules/studio";
import {
  call,
  createPipelineHarness,
  insertWorkspace,
  json,
  type PipelineHarness,
  publishTestSkill,
  studioUser,
} from "./studio-support";

let h: PipelineHarness;
let workspaceId: string;
let slug: string;

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
  const [workspace] = await h.db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  slug = workspace?.slug ?? "";
});

afterAll(async () => {
  await h?.close();
});

function files(name: string, body = "Hook first."): SkillFile[] {
  return [
    { path: "SKILL.md", content: `---\nname: ${name}\ndescription: A ladder.\n---\n\n${body}\n` },
    {
      path: "skill.json",
      content: JSON.stringify({ name, kind: "skill", description: "A Build Ladder script." }),
    },
  ];
}

/** A ready draft: a fork of a published base, edited to `body`. */
async function readyDraft(name: string, body: string): Promise<SkillDraft> {
  const base = `${name}-base`;
  await publishTestSkill(h, base, {}, files(base));
  const created = await json<SkillDraft>(
    await call(h, "POST", `/api/workspaces/${workspaceId}/skill-drafts`, {
      name,
      basedOn: { name: base },
    }),
  );
  return skillDraftsServiceFor(h.deps).update(
    created.id,
    { expectedUpdatedAt: created.updatedAt, files: files(name, body) },
    studioUser(h),
  );
}

function publish(draftId: string, body: Record<string, unknown> = {}) {
  return call(h, "POST", `/api/skill-drafts/${draftId}/publish`, body);
}

describe("publishing a skill draft", () => {
  it("publishes v1 as the person, queues the sync, then v2 from a fork", async () => {
    const name = `${slug}-ladder-style`;
    const draft = await readyDraft(name, "Version one.");
    const response = await publish(draft.id, { changelog: "First version." });
    expect(response.status).toBe(200);
    const first = await json<PublishSkillDraftResponse>(response);
    expect(first.version).toMatchObject({
      name,
      version: 1,
      changelog: "First version.",
      publishedByUser: h.userId,
    });
    expect(first.draft).toMatchObject({
      status: "published",
      publishedSkill: { name, version: 1 },
    });
    const sync = await h.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.type, "skills.sync"),
          eq(jobs.idempotencyKey, `skills:${first.version.checksum}`),
        ),
      );
    expect(sync).toHaveLength(1);
    // A published draft is read-only.
    expect((await publish(draft.id)).status).toBe(409);

    // Fork the published skill into a new draft and publish its second version.
    const fork = await json<SkillDraft>(
      await call(h, "POST", `/api/workspaces/${workspaceId}/skill-drafts`, {
        name,
        basedOn: { name },
      }),
    );
    expect(fork).toMatchObject({ status: "ready", basedOn: { name, version: 1 } });
    const edited = await skillDraftsServiceFor(h.deps).update(
      fork.id,
      { expectedUpdatedAt: fork.updatedAt, files: files(name, "Version two.") },
      studioUser(h),
    );
    const second = await json<PublishSkillDraftResponse>(await publish(edited.id));
    expect(second.version).toMatchObject({ name, version: 2 });
    const [skill] = await h.db.select().from(skills).where(eq(skills.name, name));
    expect(skill?.kind).toBe("skill");
  });

  it("answers the existing version for identical files", async () => {
    const name = `${slug}-same-style`;
    const draft = await readyDraft(name, "Same.");
    const first = await json<PublishSkillDraftResponse>(await publish(draft.id));
    const fork = await json<SkillDraft>(
      await call(h, "POST", `/api/workspaces/${workspaceId}/skill-drafts`, {
        name,
        basedOn: { name },
      }),
    );
    const again = await json<PublishSkillDraftResponse>(await publish(fork.id));
    expect(again.version).toMatchObject({ version: 1, checksum: first.version.checksum });
    expect(again.draft.status).toBe("published");
  });

  it("refuses a job token and a draft with an error check", async () => {
    const name = `${slug}-guard-style`;
    const draft = await readyDraft(name, "Guarded.");
    const [job] = await h.db
      .insert(jobs)
      .values({ type: "studio.run_skill", workspaceId, payload: {}, createdBy: h.userId })
      .returning();
    const [token] = await h.db
      .insert(apiTokens)
      .values({
        userId: h.userId,
        kind: "job",
        name: "job token",
        tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "0"),
        prefix: randomUUID().slice(0, 8),
        scopes: ["mcp:read", "mcp:write"],
        workspaceId,
        jobId: job?.id,
      })
      .returning();
    const agent: StudioActor = {
      kind: "token",
      tokenId: token?.id ?? "",
      userId: h.userId,
      jobId: job?.id ?? null,
    };
    const service = skillDraftsServiceFor(h.deps);
    await expect(service.publish(draft.id, {}, agent)).rejects.toMatchObject({ status: 403 });

    const broken = await service.update(
      draft.id,
      {
        expectedUpdatedAt: draft.updatedAt,
        files: [{ path: "skill.json", content: files(name)[1]?.content ?? "" }],
      },
      studioUser(h),
    );
    const refused = await publish(broken.id);
    expect(refused.status).toBe(422);
    const body = (await refused.json()) as {
      error: { code: string; details: { checks: { id: string }[] } };
    };
    expect(body.error.code).toBe("checks_failed");
    expect(body.error.details.checks.map((check) => check.id)).toEqual(["skill_md"]);
  });
});
