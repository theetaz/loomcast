import { randomUUID } from "node:crypto";
import {
  DEFAULT_FORMAT_RULES,
  listSchema,
  type ProgressReportInput,
  ProgressReportSchema,
  type ProgressStep,
  SkillCatalogEntrySchema,
  SkillSamplesSchema,
  SkillUsageItemSchema,
  SkillUsageSchema,
  WorkspaceSkillsSchema,
} from "@loomcast/contracts";
import { channels, postMetrics, scheduledPosts } from "@loomcast/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatsServiceFor } from "../src/modules/formats";
import { progressServiceFor } from "../src/modules/progress";
import { aggregateUsage, itemSkillUse, skillsServiceFor } from "../src/modules/skills";
import {
  call,
  createPipelineHarness,
  insertItem,
  insertWorkspace,
  type PipelineHarness,
  userOf,
} from "./pipeline-support";

let h: PipelineHarness;
let workspaceId: string;
let otherWorkspaceId: string;
let counter = 0;

/** A skill name no other test uses, so the global usage stays predictable. */
function uniqueName(label: string): string {
  counter += 1;
  return `${label}-${counter}-${randomUUID().slice(0, 6)}`;
}

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
  otherWorkspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h?.close();
});

const at = "2026-11-24T10:00:00.000Z";

function step(overrides: Partial<ProgressStep> & Pick<ProgressStep, "key">): ProgressStep {
  return {
    status: "done",
    skill: null,
    tool: null,
    startedAt: null,
    finishedAt: null,
    note: null,
    error: null,
    ...overrides,
  };
}

function report(itemId: string, steps: ProgressReportInput["steps"], revision = 1) {
  return ProgressReportSchema.parse({
    itemId,
    source: "content-machine",
    path: `brands/unfolded/content/${itemId.slice(0, 8)}`,
    steps,
    revision,
    reportedAt: at,
  });
}

async function publish(name: string, kind: "skill" | "recipe" = "skill") {
  await skillsServiceFor(h.deps).publish(
    {
      name,
      kind,
      files: [
        { path: "SKILL.md", content: `# ${name}` },
        {
          path: "skill.json",
          content: JSON.stringify({ name, kind, description: `About ${name}.` }),
        },
      ],
    },
    userOf(h),
  );
}

describe("aggregateUsage", () => {
  const rows = [
    {
      itemId: "a",
      reportedAt: new Date("2026-11-20T00:00:00.000Z"),
      steps: [
        step({ key: "idea" }),
        step({ key: "script", skill: "reels-scripting", finishedAt: "2026-11-21T09:00:00.000Z" }),
        step({ key: "voice", skill: "voiceover", tool: "cm say" }),
        step({ key: "research", skill: "reels-scripting", tool: "cm analyze" }),
      ],
    },
    {
      itemId: "b",
      reportedAt: new Date("2026-11-22T00:00:00.000Z"),
      steps: [
        step({ key: "voice", tool: "cm say", startedAt: "2026-11-23T08:00:00.000Z" }),
        step({ key: "script", skill: "reels-scripting" }),
      ],
    },
  ];

  it("counts items, steps in step order and the last use per skill, skipping steps without one", () => {
    expect(aggregateUsage(rows, "skill")).toEqual([
      {
        name: "reels-scripting",
        items: 2,
        steps: ["research", "script"],
        lastUsedAt: "2026-11-22T00:00:00.000Z",
      },
      { name: "voiceover", items: 1, steps: ["voice"], lastUsedAt: "2026-11-20T00:00:00.000Z" },
    ]);
  });

  it("counts tools the same way, preferring a step's own times to the report's", () => {
    expect(aggregateUsage(rows, "tool")).toEqual([
      { name: "cm say", items: 2, steps: ["voice"], lastUsedAt: "2026-11-23T08:00:00.000Z" },
      {
        name: "cm analyze",
        items: 1,
        steps: ["research"],
        lastUsedAt: "2026-11-20T00:00:00.000Z",
      },
    ]);
  });

  it("is empty when no step names a skill", () => {
    expect(
      aggregateUsage([{ ...rows[0], steps: [step({ key: "idea" })] } as never], "skill"),
    ).toEqual([]);
    expect(itemSkillUse(rows[1] as never, "voiceover")).toBeNull();
  });
});

describe("skill usage routes", () => {
  it("aggregates a workspace's skills and tools, marks registered skills and lists its recipes", async () => {
    const registered = uniqueName("explainer");
    const unknown = uniqueName("not-published");
    const recipe = uniqueName("recipe");
    await publish(registered);
    await publish(recipe, "recipe");
    await formatsServiceFor(h.deps).create(
      workspaceId,
      {
        name: "Explainers",
        rules: { ...structuredClone(DEFAULT_FORMAT_RULES), recipe: { name: recipe, version: 1 } },
      },
      userOf(h),
    );

    const { itemId: first } = await insertItem(h, { workspaceId, title: "How a QR code works" });
    const { itemId: second } = await insertItem(h, { workspaceId, title: "Why ice floats" });
    const { itemId: foreign } = await insertItem(h, { workspaceId: otherWorkspaceId });
    const progress = progressServiceFor(h.deps);
    await progress.report(workspaceId, [
      report(first, [
        { key: "idea", status: "done" },
        { key: "script", status: "done", skill: registered, tool: "cm say" },
        { key: "voice", status: "active", skill: unknown },
      ]),
      report(second, [{ key: "script", status: "done", skill: registered }]),
    ]);
    await progress.report(otherWorkspaceId, [
      report(foreign, [{ key: "render", status: "done", skill: registered, tool: "cm render" }]),
    ]);

    const response = await call(h, "GET", `/api/workspaces/${workspaceId}/skills`);
    expect(response.status).toBe(200);
    const body = WorkspaceSkillsSchema.parse(await response.json());
    expect(body.workspaceId).toBe(workspaceId);
    const byName = new Map(body.skills.map((entry) => [entry.name, entry]));
    expect(byName.get(registered)).toMatchObject({
      items: 2,
      steps: ["script"],
      registry: { kind: "skill", latestVersion: 1, description: `About ${registered}.` },
    });
    expect(byName.get(unknown)).toMatchObject({ items: 1, steps: ["voice"], registry: null });
    expect(body.tools.map((tool) => tool.name)).toEqual(["cm say"]);
    expect(body.recipes).toEqual([
      expect.objectContaining({
        formatName: "Explainers",
        name: recipe,
        version: 1,
        registry: expect.objectContaining({ kind: "recipe", latestVersion: 1 }),
      }),
    ]);

    const other = WorkspaceSkillsSchema.parse(
      await (await call(h, "GET", `/api/workspaces/${otherWorkspaceId}/skills`)).json(),
    );
    expect(other.skills.map((entry) => [entry.name, entry.items, entry.steps])).toEqual([
      [registered, 1, ["render"]],
    ]);
    expect(other.tools.map((tool) => tool.name)).toEqual(["cm render"]);
    expect(other.recipes).toEqual([]);

    const all = listSchema(SkillUsageSchema).parse(
      await (await call(h, "GET", "/api/skill-usage")).json(),
    );
    expect(all.items.find((entry) => entry.name === registered)).toMatchObject({
      items: 3,
      steps: ["script", "render"],
    });
    expect(all.items.find((entry) => entry.name === unknown)?.registry).toBeNull();
  });

  it("lists the items in every workspace that used a skill, with their workspace and stage", async () => {
    const name = uniqueName("voice");
    const { itemId: mine } = await insertItem(h, { workspaceId, title: "Mine" });
    const { itemId: theirs } = await insertItem(h, {
      workspaceId: otherWorkspaceId,
      title: "Theirs",
    });
    const { itemId: unrelated } = await insertItem(h, { workspaceId });
    const progress = progressServiceFor(h.deps);
    await progress.report(workspaceId, [
      report(mine, [
        { key: "idea", status: "done" },
        { key: "voice", status: "failed", skill: name, error: "No voice" },
      ]),
      report(unrelated, [{ key: "voice", status: "done", skill: uniqueName("other") }]),
    ]);
    await progress.report(otherWorkspaceId, [
      report(theirs, [
        {
          key: "voice",
          status: "done",
          skill: name,
          finishedAt: "2026-11-25T10:00:00.000Z",
        },
      ]),
    ]);

    const response = await call(h, "GET", `/api/skills/${name}/usage`);
    expect(response.status).toBe(200);
    const { items } = listSchema(SkillUsageItemSchema).parse(await response.json());
    expect(items.map((item) => [item.title, item.workspaceId, item.stage, item.health])).toEqual([
      ["Theirs", otherWorkspaceId, "voice", "idle"],
      ["Mine", workspaceId, "voice", "failed"],
    ]);
    expect(items[1]?.steps).toEqual(["voice"]);
    expect(items[1]?.workspaceSlug).toMatch(/^pipeline-/);
  });

  it("returns no items for an unused name, 404 for a name that is not a skill name or an unknown workspace", async () => {
    const unused = await call(h, "GET", `/api/skills/${uniqueName("unused")}/usage`);
    expect(unused.status).toBe(200);
    expect(await unused.json()).toEqual({ items: [] });
    expect((await call(h, "GET", "/api/skills/Not%20A%20Skill/usage")).status).toBe(404);
    expect((await call(h, "GET", `/api/workspaces/${randomUUID()}/skills`)).status).toBe(404);
  });

  it("needs a session", async () => {
    for (const path of [
      `/api/workspaces/${workspaceId}/skills`,
      "/api/skill-usage",
      "/api/skills/voiceover/usage",
    ]) {
      expect((await h.t.app.request(path)).status).toBe(401);
    }
  });
});

describe("skill samples and catalogue usage", () => {
  async function publishDeclared(name: string) {
    await skillsServiceFor(h.deps).publish(
      {
        name,
        kind: "skill",
        files: [
          { path: "SKILL.md", content: `# ${name}` },
          { path: "samples/script.txt", content: "If you drill a hole, you have a tunnel." },
          {
            path: "skill.json",
            content: JSON.stringify({
              name,
              kind: "skill",
              description: `About ${name}.`,
              produces: { type: "reel", label: "Explainer reel" },
              samples: [
                { title: "Script", path: "samples/script.txt" },
                { title: "On Instagram", url: "https://www.instagram.com/reel/abc/" },
              ],
            }),
          },
        ],
      },
      userOf(h),
    );
  }

  /** A published post of the item with a permalink and two metric captures. */
  async function publishPost(itemId: string, versionId: string) {
    const [channel] = await h.db
      .insert(channels)
      .values({
        workspaceId,
        platform: "instagram",
        displayName: `Channel ${randomUUID().slice(0, 6)}`,
        status: "disconnected",
      })
      .returning({ id: channels.id });
    if (channel === undefined) throw new Error("channel was not inserted");
    const publishedAt = new Date("2026-11-26T09:00:00.000Z");
    const [post] = await h.db
      .insert(scheduledPosts)
      .values({
        itemId,
        versionId,
        channelId: channel.id,
        scheduledAt: publishedAt,
        status: "published",
        publishedAt,
        permalink: "https://www.instagram.com/reel/made/",
      })
      .returning({ id: scheduledPosts.id });
    if (post === undefined) throw new Error("post was not inserted");
    await h.db.insert(postMetrics).values([
      { postId: post.id, views: 120, capturedAt: new Date("2026-11-27T09:00:00.000Z") },
      { postId: post.id, views: 900, capturedAt: new Date("2026-11-28T09:00:00.000Z") },
    ]);
  }

  it("answers the items a skill produced, newest first, and its declared samples with their text", async () => {
    const name = uniqueName("reel");
    await publishDeclared(name);
    const rendered = await insertItem(h, { workspaceId, title: "Rendered", level: "render" });
    const { itemId: older } = await insertItem(h, { workspaceId, title: "Older" });
    const { itemId: foreign } = await insertItem(h, { workspaceId: otherWorkspaceId });
    await publishPost(rendered.itemId, rendered.versionId);
    const progress = progressServiceFor(h.deps);
    await progress.report(workspaceId, [
      report(rendered.itemId, [
        { key: "script", status: "done", skill: name, finishedAt: "2026-11-25T10:00:00.000Z" },
        { key: "render", status: "done", skill: name, finishedAt: "2026-11-26T10:00:00.000Z" },
      ]),
      report(older, [{ key: "script", status: "done", skill: name }]),
    ]);
    await progress.report(otherWorkspaceId, [
      report(foreign, [{ key: "script", status: "done", skill: name }]),
    ]);

    const response = await call(h, "GET", `/api/skills/${name}/samples`);
    expect(response.status).toBe(200);
    const body = SkillSamplesSchema.parse(await response.json());
    expect(body.produced.map((item) => item.itemId)).toEqual([
      rendered.itemId,
      ...[older, foreign].sort(),
    ]);
    expect(body.produced[0]).toMatchObject({
      title: "Rendered",
      format: "reel",
      workspaceId,
      preview: { assetId: rendered.posterAssetId, type: "image" },
      permalink: "https://www.instagram.com/reel/made/",
      views: 900,
      publishedAt: "2026-11-26T09:00:00.000Z",
      steps: ["script", "render"],
      lastUsedAt: "2026-11-26T10:00:00.000Z",
    });
    expect(body.produced[1]).toMatchObject({ permalink: null, views: null, preview: null });
    expect(body.declared).toEqual([
      {
        title: "Script",
        path: "samples/script.txt",
        url: null,
        text: "If you drill a hole, you have a tunnel.",
      },
      { title: "On Instagram", path: null, url: "https://www.instagram.com/reel/abc/", text: null },
    ]);

    const mine = SkillSamplesSchema.parse(
      await (await call(h, "GET", `/api/skills/${name}/samples?workspaceId=${workspaceId}`)).json(),
    );
    expect(mine.produced.map((item) => item.itemId).sort()).toEqual(
      [rendered.itemId, older].sort(),
    );

    const unused = SkillSamplesSchema.parse(
      await (await call(h, "GET", `/api/skills/${uniqueName("none")}/samples`)).json(),
    );
    expect(unused).toEqual({ produced: [], declared: [] });
    expect((await call(h, "GET", "/api/skills/Not%20A%20Skill/samples")).status).toBe(404);
    expect(
      (await call(h, "GET", `/api/skills/${name}/samples?workspaceId=${randomUUID()}`)).status,
    ).toBe(404);
  });

  it("adds a workspace's usage and sample strip to the catalogue", async () => {
    const reel = uniqueName("strip-reel");
    const script = uniqueName("strip-script");
    await publishDeclared(reel);
    await skillsServiceFor(h.deps).publish(
      {
        name: script,
        kind: "skill",
        files: [
          { path: "SKILL.md", content: "# Script" },
          { path: "sample.txt", content: "If you… But… So… Congratulations!" },
          {
            path: "skill.json",
            content: JSON.stringify({
              name: script,
              kind: "skill",
              description: "Scripts.",
              produces: { type: "script", label: "Build Ladder" },
              samples: [{ title: "A ladder", path: "sample.txt" }],
            }),
          },
        ],
      },
      userOf(h),
    );
    const rendered = await insertItem(h, { workspaceId, title: "Strip", level: "render" });
    const { itemId: bare } = await insertItem(h, { workspaceId, title: "Bare" });
    await progressServiceFor(h.deps).report(workspaceId, [
      report(rendered.itemId, [{ key: "render", status: "done", skill: reel }]),
      report(bare, [{ key: "script", status: "done", skill: reel }]),
    ]);

    const plain = listSchema(SkillCatalogEntrySchema).parse(
      await (await call(h, "GET", "/api/skills")).json(),
    );
    expect(plain.items.find((entry) => entry.name === reel)).toMatchObject({
      usage: null,
      sampleStrip: null,
    });

    const response = await call(h, "GET", `/api/skills?workspaceId=${workspaceId}`);
    expect(response.status).toBe(200);
    const items = listSchema(SkillCatalogEntrySchema).parse(await response.json()).items;
    expect(items.find((entry) => entry.name === reel)).toMatchObject({
      usage: { items: 2, lastUsedAt: at },
      sampleStrip: {
        thumbnails: [{ itemId: rendered.itemId, title: "Strip", format: "reel" }],
        excerpt: null,
        producedCount: 2,
      },
    });
    expect(items.find((entry) => entry.name === script)).toMatchObject({
      usage: { items: 0, lastUsedAt: null },
      sampleStrip: {
        thumbnails: [],
        excerpt: "If you… But… So… Congratulations!",
        producedCount: 0,
      },
    });
    expect((await call(h, "GET", `/api/skills?workspaceId=${randomUUID()}`)).status).toBe(404);
  });
});
