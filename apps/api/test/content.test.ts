import { randomUUID } from "node:crypto";
import {
  ContentCountsSchema,
  type ContentItem,
  ContentItemDetailSchema,
  ContentItemSchema,
  ContentVersionSchema,
  ContentVersionSummarySchema,
  cursorPageSchema,
  EditVersionResponseSchema,
  FormatSchema,
  listSchema,
  offsetPageSchema,
  SeriesSchema,
} from "@loomcast/contracts";
import { auditLog, contentItems, contentVersions } from "@loomcast/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkspacesService } from "../src/modules/workspaces";
import {
  call,
  createPipelineHarness,
  eventsOf,
  insertAsset,
  insertItem,
  insertWorkspace,
  type PipelineHarness,
  script,
  storyboard,
} from "./pipeline-support";
import { errorCode } from "./support";

const ItemPage = cursorPageSchema(ContentItemSchema);
const NumberedPage = offsetPageSchema(ContentItemSchema);

let h: PipelineHarness;
let workspaceId: string;

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h.close();
});

async function createItem(body: Record<string, unknown>, workspace = workspaceId) {
  const response = await call(h, "POST", `/api/workspaces/${workspace}/content`, body);
  expect(response.status).toBe(201);
  return ContentItemDetailSchema.parse(await response.json());
}

async function edit(itemId: string, body: Record<string, unknown>) {
  return call(h, "POST", `/api/content/${itemId}/versions`, body);
}

async function editOk(itemId: string, body: Record<string, unknown>) {
  const response = await edit(itemId, body);
  expect(response.status, await response.clone().text()).toBe(201);
  return EditVersionResponseSchema.parse(await response.json());
}

async function newSeries(workspace = workspaceId) {
  const format = FormatSchema.parse(
    await (await call(h, "POST", `/api/workspaces/${workspace}/formats`, { name: "Fmt" })).json(),
  );
  const series = SeriesSchema.parse(
    await (
      await call(h, "POST", `/api/workspaces/${workspace}/series`, {
        name: "Series",
        formatId: format.id,
      })
    ).json(),
  );
  return { format, series };
}

describe("content items", () => {
  it("creates an idea with version 1 and publishes content.item.created", async () => {
    const { format, series } = await newSeries();
    const created = await createItem({
      title: "Borrow checker basics",
      pitch: "",
      topic: "rust",
      seriesId: series.id,
      targetAt: "2026-11-02T09:00:00.000Z",
    });
    expect(created.item).toMatchObject({
      state: "idea",
      versionNo: 1,
      pitch: null,
      topic: "rust",
      seriesId: series.id,
      targetAt: "2026-11-02T09:00:00.000Z",
      createdVia: "ui",
      createdBy: h.userId,
      durationMs: null,
      posterAssetId: null,
      autopilotTarget: null,
      lastError: null,
    });
    expect(created.currentVersion).toMatchObject({
      versionNo: 1,
      stage: "idea",
      script: null,
      storyboard: null,
      createdVia: "system",
      formatVersionId: format.currentVersion.id,
    });
    expect(created.versions).toHaveLength(1);
    expect(created.activeJob).toBeNull();
    const [event] = eventsOf(h.live, "content.item.created").filter(
      (entry) => entry.payload.item.id === created.item.id,
    );
    expect(event?.payload.item.currentVersionId).toBe(created.currentVersion.id);
  });

  it("refuses series of other workspaces, archived series and archived workspaces", async () => {
    const other = await newSeries(await insertWorkspace(h));
    const foreign = await call(h, "POST", `/api/workspaces/${workspaceId}/content`, {
      title: "Foreign",
      seriesId: other.series.id,
    });
    expect(foreign.status).toBe(400);

    const { series } = await newSeries();
    await call(h, "POST", `/api/series/${series.id}/archive`);
    const closed = await call(h, "POST", `/api/workspaces/${workspaceId}/content`, {
      title: "Closed",
      seriesId: series.id,
    });
    expect(closed.status).toBe(409);

    const archived = await insertWorkspace(h, "archived");
    const late = await call(h, "POST", `/api/workspaces/${archived}/content`, { title: "Late" });
    expect(late.status).toBe(409);
  });

  it("gets, renames and lists versions of an item", async () => {
    const created = await createItem({ title: "Original", pitch: "First pitch" });
    const id = created.item.id;
    const patched = await call(h, "PATCH", `/api/content/${id}`, { title: "Renamed", pitch: null });
    expect(patched.status).toBe(200);
    const item = ContentItemSchema.parse(await patched.json());
    expect(item).toMatchObject({ title: "Renamed", pitch: null, versionNo: 1, state: "idea" });

    const detail = ContentItemDetailSchema.parse(
      await (await call(h, "GET", `/api/content/${id}`)).json(),
    );
    expect(detail.item.title).toBe("Renamed");

    await editOk(id, { baseVersionId: detail.currentVersion.id, script: script() });
    const list = listSchema(ContentVersionSummarySchema).parse(
      await (await call(h, "GET", `/api/content/${id}/versions`)).json(),
    );
    expect(list.items.map((version) => [version.versionNo, version.hasScript])).toEqual([
      [2, true],
      [1, false],
    ]);
    const first = await call(h, "GET", `/api/content/${id}/versions/${detail.currentVersion.id}`);
    expect(ContentVersionSchema.parse(await first.json()).versionNo).toBe(1);

    const missing = randomUUID();
    expect((await call(h, "GET", `/api/content/${missing}`)).status).toBe(404);
    expect((await call(h, "GET", `/api/content/${id}/versions/${missing}`)).status).toBe(404);
    expect((await call(h, "GET", `/api/content/${missing}/versions`)).status).toBe(404);
    expect((await call(h, "PATCH", `/api/content/${missing}`, { title: "X" })).status).toBe(404);
  });

  it("counts live items in the workspace stats", async () => {
    const workspace = await insertWorkspace(h);
    await createItem({ title: "One" }, workspace);
    await insertItem(h, { workspaceId: workspace, state: "archived" });
    const stats = await createWorkspacesService(h.deps).stats(workspace);
    expect(stats.items).toBe(1);
  });
});

describe("content list", () => {
  let workspace: string;
  let seriesId: string;
  const ids: string[] = [];

  beforeAll(async () => {
    workspace = await insertWorkspace(h);
    ({
      series: { id: seriesId },
    } = await newSeries(workspace));
    for (let index = 0; index < 5; index += 1) {
      const created = await createItem(
        {
          title: index === 2 ? "Async 100% explained" : `Item ${index}`,
          seriesId: index < 2 ? seriesId : undefined,
          targetAt: `2026-11-0${index + 1}T09:00:00.000Z`,
        },
        workspace,
      );
      ids.push(created.item.id);
    }
    await call(h, "POST", `/api/content/${ids[4]}/archive`);
  });

  async function list(query: string) {
    const response = await call(h, "GET", `/api/content?workspaceId=${workspace}${query}`);
    expect(response.status).toBe(200);
    return ItemPage.parse(await response.json());
  }

  it("pages most recently updated first and leaves archived items out", async () => {
    const seen: ContentItem[] = [];
    let cursor: string | null = null;
    do {
      const page = await list(`&limit=2${cursor === null ? "" : `&cursor=${cursor}`}`);
      seen.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(seen.map((item) => item.id)).toEqual([ids[3], ids[2], ids[1], ids[0]]);
  });

  it("filters by states, series, text and target range", async () => {
    const archived = await list("&states=archived");
    expect(archived.items.map((item) => item.id)).toEqual([ids[4]]);
    const both = await list("&states=idea,archived");
    expect(both.items).toHaveLength(5);
    const repeated = await list("&states=idea&states=archived");
    expect(repeated.items).toHaveLength(5);

    const inSeries = await list(`&seriesId=${seriesId}`);
    expect(inSeries.items.map((item) => item.id).sort()).toEqual([ids[0], ids[1]].sort());

    // `%` is matched literally, not as a wildcard.
    const text = await list(`&q=${encodeURIComponent("100%")}`);
    expect(text.items.map((item) => item.id)).toEqual([ids[2]]);

    const range = await list(
      "&targetFrom=2026-11-02T00:00:00.000Z&targetTo=2026-11-03T23:00:00.000Z",
    );
    expect(range.items.map((item) => item.id).sort()).toEqual([ids[1], ids[2]].sort());
  });

  async function numbered(query: string) {
    const response = await call(h, "GET", `/api/content/pages?workspaceId=${workspace}${query}`);
    expect(response.status, await response.clone().text()).toBe(200);
    return NumberedPage.parse(await response.json());
  }

  it("reads numbered pages with a total and answers the last page past the end", async () => {
    const first = await numbered("&pageSize=3");
    expect(first).toMatchObject({ total: 4, page: 1, pageSize: 3, pageCount: 2 });
    expect(first.items.map((item) => item.id)).toEqual([ids[3], ids[2], ids[1]]);
    const second = await numbered("&pageSize=3&page=2");
    expect(second.items.map((item) => item.id)).toEqual([ids[0]]);
    const past = await numbered("&pageSize=3&page=9");
    expect(past).toMatchObject({ page: 2, pageCount: 2 });
    expect(past.items.map((item) => item.id)).toEqual([ids[0]]);
    const none = await numbered(`&q=${encodeURIComponent("no such title")}&page=4`);
    expect(none).toMatchObject({ items: [], total: 0, page: 1, pageCount: 1 });
    // The same filters as the cursor list.
    const archived = await numbered("&states=archived");
    expect(archived.items.map((item) => item.id)).toEqual([ids[4]]);
  });

  it("sorts numbered pages by a column, empty values last in either direction", async () => {
    const order = async (sort: string) =>
      (await numbered(`&sort=${sort}`)).items.map((item) => item.id);
    expect(await order("title")).toEqual([ids[2], ids[0], ids[1], ids[3]]);
    expect(await order("-title")).toEqual([ids[3], ids[1], ids[0], ids[2]]);
    expect(await order("target")).toEqual([ids[0], ids[1], ids[2], ids[3]]);
    expect(await order("-target")).toEqual([ids[3], ids[2], ids[1], ids[0]]);
    // Ties keep the most recently updated first; items without a series go last both ways.
    expect(await order("series")).toEqual([ids[1], ids[0], ids[3], ids[2]]);
    expect(await order("-series")).toEqual([ids[1], ids[0], ids[3], ids[2]]);

    // Walking the pages one row at a time visits every item once, despite the ties.
    const walked: string[] = [];
    for (let page = 1; page <= 4; page += 1) {
      walked.push(
        ...(await numbered(`&sort=series&pageSize=1&page=${page}`)).items.map((i) => i.id),
      );
    }
    expect(walked).toEqual([ids[1], ids[0], ids[3], ids[2]]);
  });

  it("counts items in all and per state", async () => {
    const counts = async (query: string) => {
      const response = await call(h, "GET", `/api/content/counts?workspaceId=${workspace}${query}`);
      expect(response.status).toBe(200);
      return ContentCountsSchema.parse(await response.json());
    };
    expect(await counts("")).toEqual({ total: 4, byState: { idea: 4 }, byFormat: { reel: 4 } });
    expect(await counts("&states=idea,archived")).toEqual({
      total: 5,
      byState: { idea: 4, archived: 1 },
      byFormat: { reel: 5 },
    });
  });

  it("rejects bad pages and sorts", async () => {
    for (const query of ["&page=0", "&pageSize=101", "&sort=nope", "&page=abc"]) {
      const response = await call(h, "GET", `/api/content/pages?workspaceId=${workspace}${query}`);
      expect(response.status, query).toBe(400);
    }
    expect((await call(h, "GET", `/api/content/pages?workspaceId=${randomUUID()}`)).status).toBe(
      404,
    );
    expect((await call(h, "GET", `/api/content/counts?workspaceId=${randomUUID()}`)).status).toBe(
      404,
    );
  });

  it("rejects bad cursors and unknown workspaces", async () => {
    const bad = await call(h, "GET", `/api/content?workspaceId=${workspace}&cursor=bm9wZQ`);
    expect(bad.status).toBe(400);
    expect((await call(h, "GET", `/api/content?workspaceId=${randomUUID()}`)).status).toBe(404);
    expect((await call(h, "GET", "/api/content?states=nope")).status).toBe(400);
  });
});

describe("content by post format", () => {
  let workspace: string;
  const byFormat: Record<string, string> = {};

  beforeAll(async () => {
    workspace = await insertWorkspace(h);
    for (const format of ["reel", "carousel", "image"] as const) {
      const created = await createItem({ title: `A ${format}`, format }, workspace);
      byFormat[format] = created.item.id;
    }
    const second = await createItem({ title: "Another reel", format: "reel" }, workspace);
    byFormat.secondReel = second.item.id;
  });

  it("filters the list, the pages and the counts by format, and counts each format", async () => {
    const listed = await call(h, "GET", `/api/content?workspaceId=${workspace}&formats=carousel`);
    expect(listed.status).toBe(200);
    expect(ItemPage.parse(await listed.json()).items.map((item) => item.id)).toEqual([
      byFormat.carousel,
    ]);

    const paged = await call(
      h,
      "GET",
      `/api/content/pages?workspaceId=${workspace}&formats=reel,image&sort=title`,
    );
    expect(paged.status).toBe(200);
    const page = NumberedPage.parse(await paged.json());
    expect(page.total).toBe(3);
    expect(page.items.map((item) => item.format).sort()).toEqual(["image", "reel", "reel"]);

    const counts = await call(
      h,
      "GET",
      `/api/content/counts?workspaceId=${workspace}&formats=reel`,
    );
    expect(counts.status).toBe(200);
    // The totals follow the filter; each type chip counts what choosing it would list.
    expect(ContentCountsSchema.parse(await counts.json())).toEqual({
      total: 2,
      byState: { idea: 2 },
      byFormat: { reel: 2, carousel: 1, image: 1 },
    });
  });

  it("rejects an unknown format", async () => {
    for (const path of ["/api/content", "/api/content/pages", "/api/content/counts"]) {
      const response = await call(h, "GET", `${path}?workspaceId=${workspace}&formats=podcast`);
      expect(response.status, path).toBe(400);
      expect(await errorCode(response)).toBe("validation_failed");
    }
  });
});

describe("version edits", () => {
  async function currentOf(itemId: string) {
    const [row] = await h.db
      .select()
      .from(contentVersions)
      .innerJoin(contentItems, eq(contentItems.currentVersionId, contentVersions.id))
      .where(eq(contentItems.id, itemId));
    if (row === undefined) throw new Error("no current version");
    return { version: row.content_versions, item: row.content_items };
  }

  it("walks an idea through script, storyboard and voice with user edits", async () => {
    const created = await createItem({ title: "Walk" });
    const id = created.item.id;
    const v2 = await editOk(id, { baseVersionId: created.currentVersion.id, script: script() });
    expect(v2.item.state).toBe("script");
    expect(v2.version).toMatchObject({ versionNo: 2, stage: "script", createdVia: "ui" });
    expect(v2.version.parentVersionId).toBe(created.currentVersion.id);

    const v3 = await editOk(id, { baseVersionId: v2.version.id, storyboard: storyboard() });
    expect(v3.item.state).toBe("storyboard");
    expect(v3.version.script).toEqual(script());

    const voice = await insertAsset(h.db, { workspaceId, itemId: id, kind: "voice" });
    const v4 = await editOk(id, { baseVersionId: v3.version.id, voiceAssetId: voice });
    expect(v4.item.state).toBe("voice");
    expect(v4.version.voiceAssetId).toBe(voice);

    const created4 = eventsOf(h.live, "content.version.created").filter(
      (event) => event.payload.version.itemId === id,
    );
    expect(created4.map((event) => event.payload.version.versionNo)).toEqual([2, 3, 4]);
    const audits = await h.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(and(eq(auditLog.targetId, id), eq(auditLog.action, "content.version.created")));
    expect(audits).toHaveLength(3);
  });

  it("clears voice, render, poster and storyboard when the script changes", async () => {
    const inserted = await insertItem(h, { workspaceId, state: "render", level: "render" });
    const result = await editOk(inserted.itemId, {
      baseVersionId: inserted.versionId,
      script: script({ hook: "A different opening line." }),
    });
    expect(result.item.state).toBe("script");
    expect(result.version).toMatchObject({
      stage: "script",
      voiceAssetId: null,
      renderAssetId: null,
      posterAssetId: null,
      storyboard: null,
      hasScript: true,
    });
    expect(result.item.durationMs).toBeNull();
    expect(result.item.posterAssetId).toBeNull();
  });

  it("keeps a storyboard sent together with a changed script", async () => {
    const inserted = await insertItem(h, { workspaceId, state: "render", level: "render" });
    const board = storyboard({ styleId: "bold-grid" });
    const result = await editOk(inserted.itemId, {
      baseVersionId: inserted.versionId,
      script: script({ hook: "New hook." }),
      storyboard: board,
    });
    expect(result.item.state).toBe("storyboard");
    expect(result.version.storyboard).toEqual(board);
    expect(result.version.voiceAssetId).toBeNull();
  });

  it("clears render and poster when the storyboard changes, keeping the voice", async () => {
    const inserted = await insertItem(h, { workspaceId, state: "render", level: "render" });
    const result = await editOk(inserted.itemId, {
      baseVersionId: inserted.versionId,
      storyboard: storyboard({ styleId: "minimal" }),
    });
    expect(result.item.state).toBe("voice");
    expect(result.version).toMatchObject({
      voiceAssetId: inserted.voiceAssetId,
      renderAssetId: null,
      posterAssetId: null,
    });
    expect(result.version.script).toEqual(script());
  });

  it("clears the render for a new voice take of the same item only", async () => {
    const inserted = await insertItem(h, { workspaceId, state: "render", level: "render" });
    const take = await insertAsset(h.db, { workspaceId, itemId: inserted.itemId, kind: "voice" });
    const result = await editOk(inserted.itemId, {
      baseVersionId: inserted.versionId,
      voiceAssetId: take,
    });
    expect(result.item.state).toBe("voice");
    expect(result.version).toMatchObject({
      voiceAssetId: take,
      renderAssetId: null,
      posterAssetId: null,
    });

    const other = await insertItem(h, { workspaceId, state: "idea" });
    const foreign = await insertAsset(h.db, { workspaceId, itemId: other.itemId, kind: "voice" });
    const pending = await insertAsset(h.db, {
      workspaceId,
      itemId: inserted.itemId,
      kind: "voice",
      status: "pending",
    });
    const wrongKind = await insertAsset(h.db, {
      workspaceId,
      itemId: inserted.itemId,
      kind: "render",
    });
    for (const voiceAssetId of [foreign, pending, wrongKind, randomUUID()]) {
      const response = await edit(inserted.itemId, {
        baseVersionId: result.version.id,
        voiceAssetId,
      });
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe("validation_failed");
    }
  });

  it("does not invalidate anything for an identical script", async () => {
    const inserted = await insertItem(h, { workspaceId, state: "render", level: "render" });
    const result = await editOk(inserted.itemId, {
      baseVersionId: inserted.versionId,
      script: script(),
      notes: "Same words",
    });
    expect(result.item.state).toBe("render");
    expect(result.version.renderAssetId).toBe(inserted.renderAssetId);
    expect(result.version.notes).toBe("Same words");
  });

  it("keeps an item in review or approved for a caption change", async () => {
    for (const state of ["review", "approved"] as const) {
      const inserted = await insertItem(h, { workspaceId, state, level: "render" });
      const result = await editOk(inserted.itemId, {
        baseVersionId: inserted.versionId,
        caption: "A sharper caption",
      });
      expect(result.item.state).toBe(state);
      expect(result.version).toMatchObject({ caption: "A sharper caption", stage: state });
      expect(result.version.renderAssetId).toBe(inserted.renderAssetId);
    }
  });

  it("sends an approved item back into production when its script changes", async () => {
    const inserted = await insertItem(h, { workspaceId, state: "approved", level: "render" });
    const result = await editOk(inserted.itemId, {
      baseVersionId: inserted.versionId,
      script: script({ cta: "Subscribe." }),
    });
    expect(result.item.state).toBe("script");
  });

  it("answers 409 for a stale base version and writes nothing", async () => {
    const created = await createItem({ title: "Stale" });
    const first = await editOk(created.item.id, {
      baseVersionId: created.currentVersion.id,
      script: script(),
    });
    const stale = await edit(created.item.id, {
      baseVersionId: created.currentVersion.id,
      script: script({ hook: "Lost update" }),
    });
    expect(stale.status).toBe(409);
    const body = (await stale.json()) as {
      error: { code: string; details: { reason: string; currentVersionId: string } };
    };
    expect(body.error.code).toBe("conflict");
    expect(body.error.details).toEqual({
      reason: "stale_version",
      currentVersionId: first.version.id,
    });
    const { version } = await currentOf(created.item.id);
    expect(version.id).toBe(first.version.id);
    expect(version.versionNo).toBe(2);
  });

  it("refuses edits the state machine does not allow", async () => {
    for (const state of ["scheduled", "published", "archived"] as const) {
      const inserted = await insertItem(h, { workspaceId, state, level: "render" });
      const response = await edit(inserted.itemId, {
        baseVersionId: inserted.versionId,
        caption: "Too late",
      });
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe("invalid_transition");
    }
    // An idea needs a script before it gets a version of its own.
    const idea = await createItem({ title: "Bare" });
    const notes = await edit(idea.item.id, {
      baseVersionId: idea.currentVersion.id,
      notes: "Just a note",
    });
    expect(notes.status).toBe(409);
    expect((await edit(randomUUID(), { baseVersionId: randomUUID(), notes: "x" })).status).toBe(
      404,
    );
    const empty = await edit(idea.item.id, { baseVersionId: idea.currentVersion.id });
    expect(empty.status).toBe(400);
  });
});
