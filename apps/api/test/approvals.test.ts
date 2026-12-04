import type {
  ApprovalItemsPage,
  ApprovalsInbox,
  FormatRules,
  MissedPostsPage,
} from "@loomcast/contracts";
import { contentItems, reviews } from "@loomcast/db";
import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { transaction } from "../src/lib/db";
import { cadenceServiceFor } from "../src/modules/cadence";
import { contentServiceFor, SYSTEM_ACTOR } from "../src/modules/content";
import {
  type CalendarHarness,
  createCalendarHarness,
  createSeries,
  insertChannel,
  insertPost,
  linkChannel,
  pendingTask,
  postsOf,
  rulesWith,
} from "./calendar-support";
import {
  call,
  eventsOf,
  insertAsset,
  insertItem,
  insertWorkspace,
  internalOf,
  script,
  storyboard,
  userOf,
} from "./pipeline-support";
import { send } from "./support";

let h: CalendarHarness;

beforeEach(async () => {
  h = await createCalendarHarness();
});

afterEach(async () => {
  await h.close();
});

/** A series on two channels, planned; `requiresApproval` applies to the second channel. */
async function plannedSeries(
  publishMode: FormatRules["publishMode"],
  secondRequiresApproval = false,
) {
  const workspaceId = await insertWorkspace(h);
  const setup = await createSeries(
    h,
    workspaceId,
    rulesWith(
      { days: ["mon", "wed", "fri"], slots: ["09:00"], tz: "UTC", leadTimeHours: 1 },
      { publishMode },
    ),
  );
  const first = await insertChannel(h, workspaceId, { platform: "instagram" });
  const second = await insertChannel(h, workspaceId, {
    platform: "facebook",
    requiresApproval: secondRequiresApproval,
  });
  await linkChannel(h, setup.seriesId, first);
  await linkChannel(h, setup.seriesId, second);
  await cadenceServiceFor(h.deps).plan(setup.seriesId);
  const [item] = await h.db
    .select()
    .from(contentItems)
    .where(eq(contentItems.seriesId, setup.seriesId))
    .orderBy(asc(contentItems.targetAt));
  if (item === undefined) throw new Error("nothing was planned");
  return { workspaceId, ...setup, first, second, item };
}

/** Production finishing: a rendered version that goes straight to review. */
async function renderToReview(workspaceId: string, itemId: string): Promise<string> {
  const voiceAssetId = await insertAsset(h.db, {
    workspaceId,
    itemId,
    kind: "voice",
    durationMs: 31_000,
  });
  const renderAssetId = await insertAsset(h.db, {
    workspaceId,
    itemId,
    kind: "render",
    durationMs: 31_000,
  });
  const posterAssetId = await insertAsset(h.db, { workspaceId, itemId, kind: "poster" });
  const result = await transaction(h.db, (tx) =>
    contentServiceFor(h.deps).createVersion(
      tx,
      itemId,
      { script: script(), storyboard: storyboard(), voiceAssetId, renderAssetId, posterAssetId },
      SYSTEM_ACTOR,
      { state: "review" },
    ),
  );
  await h.settle();
  return result.version.id;
}

async function stateOf(itemId: string) {
  const [row] = await h.db.select().from(contentItems).where(eq(contentItems.id, itemId));
  return row?.state;
}

describe("approval rules", () => {
  it("approves an item whose posts are all auto, and queues its posts with that version", async () => {
    const { workspaceId, item } = await plannedSeries("auto");
    const versionId = await renderToReview(workspaceId, item.id);

    const [review] = await h.db.select().from(reviews).where(eq(reviews.itemId, item.id));
    expect(review).toMatchObject({ decision: "approve", actorKind: "system", versionId });
    expect(await stateOf(item.id)).toBe("scheduled");
    const vias = internalOf(h.internal, "content.item.state_changed")
      .filter((event) => event.payload.itemId === item.id)
      .map((event) => `${event.payload.from}>${event.payload.to}:${event.payload.via}`);
    expect(vias).toEqual([
      "idea>review:submit",
      "review>approved:auto_approve",
      "approved>scheduled:schedule",
    ]);

    const posts = await postsOf(h, item.id);
    expect(posts).toHaveLength(2);
    for (const post of posts) {
      expect(post).toMatchObject({ status: "queued", versionId });
      const task = await pendingTask(h, `publish:${post.id}`);
      expect(task?.runAt.getTime()).toBe(post.scheduledAt.getTime());
    }
    const queued = eventsOf(h.live, "post.updated").filter(
      (event) => event.payload.post.itemId === item.id && event.payload.post.status === "queued",
    );
    expect(queued).toHaveLength(2);
    expect(queued.every((event) => event.payload.post.item.state === "scheduled")).toBe(true);
  });

  it("publishes the approved version in dry-run at the slot", async () => {
    const { workspaceId, item } = await plannedSeries("auto");
    const versionId = await renderToReview(workspaceId, item.id);
    h.clock.set(item.targetAt ?? new Date());
    await h.deps.scheduler.tick();
    await h.deps.scheduler.idle();
    await h.settle();
    const posts = await postsOf(h, item.id);
    expect(posts.map((post) => post.status)).toEqual(["published", "published"]);
    for (const post of posts) {
      expect(post.versionId).toBe(versionId);
      expect(post.permalink).toMatch(/^dryrun:\/\//);
    }
    expect(await stateOf(item.id)).toBe("published");
  });

  it("waits for a person when any post needs approval, then queues on approval", async () => {
    const { workspaceId, item, second } = await plannedSeries("auto", true);
    const versionId = await renderToReview(workspaceId, item.id);
    expect(await stateOf(item.id)).toBe("review");
    expect((await postsOf(h, item.id)).every((post) => post.status === "planned")).toBe(true);

    const inbox = await call(h, "GET", `/api/approvals?workspaceId=${workspaceId}`);
    expect(inbox.status).toBe(200);
    const body = (await inbox.json()) as ApprovalsInbox;
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.item.id).toBe(item.id);
    expect(body.items[0]?.deadlineAt).toBe(item.targetAt?.toISOString());
    expect(body.items[0]?.posts.map((post) => post.publishMode).sort()).toEqual([
      "approval",
      "auto",
    ]);
    expect(body.items[0]?.posts.find((post) => post.channelId === second)?.publishMode).toBe(
      "approval",
    );

    const approved = await call(h, "POST", `/api/content/${item.id}/reviews`, {
      versionId,
      decision: "approve",
    });
    expect(approved.status).toBe(201);
    await h.settle();
    expect(await stateOf(item.id)).toBe("scheduled");
    for (const post of await postsOf(h, item.id)) {
      expect(post).toMatchObject({ status: "queued", versionId });
    }
    const after = (await (await call(h, "GET", "/api/approvals")).json()) as ApprovalsInbox;
    expect(after.items.some((entry) => entry.item.id === item.id)).toBe(false);
  });

  it("keeps an approval-mode item in review", async () => {
    const { workspaceId, item } = await plannedSeries("approval");
    await renderToReview(workspaceId, item.id);
    expect(await stateOf(item.id)).toBe("review");
    const [review] = await h.db.select().from(reviews).where(eq(reviews.itemId, item.id));
    expect(review).toBeUndefined();
  });

  it("does not approve an item without planned posts, even in auto mode", async () => {
    const workspaceId = await insertWorkspace(h);
    const { seriesId } = await createSeries(h, workspaceId, rulesWith({}, { publishMode: "auto" }));
    const created = await contentServiceFor(h.deps).create(
      workspaceId,
      { title: "Loose idea", seriesId },
      userOf(h),
    );
    await renderToReview(workspaceId, created.item.id);
    expect(await stateOf(created.item.id)).toBe("review");
  });

  it("takes queued posts back to planned when the item leaves approval", async () => {
    const workspaceId = await insertWorkspace(h);
    const channel = await insertChannel(h, workspaceId);
    const item = await insertItem(h, { workspaceId, state: "approved", level: "render" });
    const post = await insertPost(h, {
      itemId: item.itemId,
      channelId: channel,
      scheduledAt: new Date("2026-10-14T09:00:00.000Z"),
      status: "queued",
      versionId: item.versionId,
    });
    await transaction(h.db, (tx) =>
      contentServiceFor(h.deps).transition(tx, item.itemId, "script", userOf(h), { via: "edit" }),
    );
    await h.settle();
    const [after] = await postsOf(h, item.itemId);
    expect(after).toMatchObject({ id: post.id, status: "planned", versionId: null });
    expect(after?.updatedAt.getTime()).toBeGreaterThan(post.updatedAt.getTime());
  });

  it("moves queued posts to a new approved version and schedules the item", async () => {
    const workspaceId = await insertWorkspace(h);
    const channel = await insertChannel(h, workspaceId);
    const item = await insertItem(h, { workspaceId, state: "approved", level: "render" });
    await insertPost(h, {
      itemId: item.itemId,
      channelId: channel,
      scheduledAt: new Date("2026-10-14T09:00:00.000Z"),
      status: "queued",
      versionId: item.versionId,
    });
    const edited = await contentServiceFor(h.deps).edit(
      item.itemId,
      { baseVersionId: item.versionId, caption: "A sharper caption" },
      userOf(h),
    );
    await h.settle();
    expect(edited.version.id).not.toBe(item.versionId);
    const [post] = await postsOf(h, item.itemId);
    expect(post).toMatchObject({ status: "queued", versionId: edited.version.id });
    expect(await stateOf(item.itemId)).toBe("scheduled");
  });

  it("returns posts to planned when a person unschedules the item", async () => {
    const workspaceId = await insertWorkspace(h);
    const channel = await insertChannel(h, workspaceId);
    const item = await insertItem(h, { workspaceId, state: "scheduled", level: "render" });
    await insertPost(h, {
      itemId: item.itemId,
      channelId: channel,
      scheduledAt: new Date("2026-10-14T09:00:00.000Z"),
      status: "queued",
      versionId: item.versionId,
    });
    await transaction(h.db, (tx) =>
      contentServiceFor(h.deps).transition(tx, item.itemId, "approved", userOf(h), {
        via: "unschedule",
      }),
    );
    await h.settle();
    expect(await stateOf(item.itemId)).toBe("approved");
    const [post] = await postsOf(h, item.itemId);
    expect(post).toMatchObject({ status: "planned", versionId: null });
  });

  it("cancels the open posts of an archived item", async () => {
    const { item } = await plannedSeries("approval");
    await contentServiceFor(h.deps).archive(item.id, userOf(h));
    await h.settle();
    expect((await postsOf(h, item.id)).map((post) => post.status)).toEqual([
      "cancelled",
      "cancelled",
    ]);
  });
});

describe("approvals inbox", () => {
  it("orders items by deadline and lists missed posts, most recent first", async () => {
    const workspaceId = await insertWorkspace(h);
    const otherWorkspace = await insertWorkspace(h);
    const channel = await insertChannel(h, workspaceId);
    const late = await insertItem(h, { workspaceId, state: "review", level: "render" });
    const soon = await insertItem(h, { workspaceId, state: "review", level: "render" });
    const none = await insertItem(h, { workspaceId, state: "review", level: "render" });
    const elsewhere = await insertItem(h, {
      workspaceId: otherWorkspace,
      state: "review",
      level: "render",
    });
    await insertPost(h, {
      itemId: late.itemId,
      channelId: channel,
      scheduledAt: new Date("2026-10-20T09:00:00.000Z"),
    });
    await insertPost(h, {
      itemId: soon.itemId,
      channelId: channel,
      scheduledAt: new Date("2026-10-13T09:00:00.000Z"),
    });
    const idea = await insertItem(h, { workspaceId, state: "idea" });
    const ideaTwo = await insertItem(h, { workspaceId, state: "idea" });
    const older = await insertPost(h, {
      itemId: idea.itemId,
      channelId: channel,
      scheduledAt: new Date("2026-10-05T09:00:00.000Z"),
      status: "missed",
    });
    const newer = await insertPost(h, {
      itemId: ideaTwo.itemId,
      channelId: channel,
      scheduledAt: new Date("2026-10-09T09:00:00.000Z"),
      status: "missed",
    });

    const response = await call(h, "GET", `/api/approvals?workspaceId=${workspaceId}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const inbox = (await response.json()) as ApprovalsInbox;
    expect(inbox.items.map((entry) => entry.item.id)).toEqual([
      soon.itemId,
      late.itemId,
      none.itemId,
    ]);
    expect(inbox.items.map((entry) => entry.deadlineAt)).toEqual([
      "2026-10-13T09:00:00.000Z",
      "2026-10-20T09:00:00.000Z",
      null,
    ]);
    expect(inbox.missed.map((post) => post.id)).toEqual([newer.id, older.id]);

    const everything = (await (await call(h, "GET", "/api/approvals")).json()) as ApprovalsInbox;
    expect(everything.items.map((entry) => entry.item.id)).toContain(elsewhere.itemId);
    expect((await call(h, "GET", "/api/approvals?workspaceId=nope")).status).toBe(400);
  });
});

describe("approvals pages", () => {
  async function setUpdatedAt(itemId: string, at: string) {
    await h.db
      .update(contentItems)
      .set({ updatedAt: new Date(at) })
      .where(eq(contentItems.id, itemId));
  }

  async function inboxPage(query: string): Promise<ApprovalItemsPage> {
    const response = await call(h, "GET", `/api/approvals/pages?${query}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return (await response.json()) as ApprovalItemsPage;
  }

  async function missedPage(query: string): Promise<MissedPostsPage> {
    const response = await call(h, "GET", `/api/approvals/missed/pages?${query}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return (await response.json()) as MissedPostsPage;
  }

  it("pages items in the inbox's order, sorted by the server, with the due and missed counts", async () => {
    // The clock reads Monday 2026-10-12T00:00Z.
    const workspaceId = await insertWorkspace(h);
    const otherWorkspace = await insertWorkspace(h);
    const channel = await insertChannel(h, workspaceId);
    const otherChannel = await insertChannel(h, otherWorkspace);
    const review = () => insertItem(h, { workspaceId, state: "review", level: "render" });
    const overdue = await review();
    const soon = await review();
    const tomorrow = await review();
    const tieOlder = await review();
    const tieNewer = await review();
    const later = await review();
    const noneOldest = await review();
    const noneA = await review();
    const noneB = await review();
    const elsewhere = await insertItem(h, {
      workspaceId: otherWorkspace,
      state: "review",
      level: "render",
    });
    const post = (itemId: string, scheduledAt: string, status?: "cancelled" | "missed") =>
      insertPost(h, {
        itemId,
        channelId: channel,
        scheduledAt: new Date(scheduledAt),
        ...(status === undefined ? {} : { status }),
      });
    await post(overdue.itemId, "2026-10-11T09:00:00.000Z");
    const soonPost = await insertPost(h, {
      itemId: soon.itemId,
      channelId: channel,
      scheduledAt: new Date("2026-10-12T20:00:00.000Z"),
      status: "queued",
      versionId: soon.versionId,
    });
    // Only open posts count: a cancelled post earlier than every other is neither listed nor a
    // deadline.
    await post(soon.itemId, "2026-10-11T01:00:00.000Z", "cancelled");
    await post(tomorrow.itemId, "2026-10-13T09:00:00.000Z");
    await post(tieOlder.itemId, "2026-10-15T09:00:00.000Z");
    await post(tieNewer.itemId, "2026-10-15T09:00:00.000Z");
    await post(later.itemId, "2026-10-20T09:00:00.000Z");
    await setUpdatedAt(tieOlder.itemId, "2026-10-01T00:00:00.000Z");
    await setUpdatedAt(tieNewer.itemId, "2026-10-02T00:00:00.000Z");
    await setUpdatedAt(noneOldest.itemId, "2026-09-01T00:00:00.000Z");
    await setUpdatedAt(noneA.itemId, "2026-09-05T00:00:00.000Z");
    await setUpdatedAt(noneB.itemId, "2026-09-05T00:00:00.000Z");
    const idea = await insertItem(h, { workspaceId, state: "idea" });
    await post(idea.itemId, "2026-10-09T09:00:00.000Z", "missed");
    await insertPost(h, {
      itemId: idea.itemId,
      channelId: await insertChannel(h, workspaceId),
      scheduledAt: new Date("2026-10-10T09:00:00.000Z"),
      status: "missed",
    });
    const otherIdea = await insertItem(h, { workspaceId: otherWorkspace, state: "idea" });
    await insertPost(h, {
      itemId: otherIdea.itemId,
      channelId: otherChannel,
      scheduledAt: new Date("2026-10-08T09:00:00.000Z"),
      status: "missed",
    });

    const [firstNone, secondNone] = [noneA.itemId, noneB.itemId].sort();
    const expected = [
      overdue.itemId,
      soon.itemId,
      tomorrow.itemId,
      tieOlder.itemId,
      tieNewer.itemId,
      later.itemId,
      noneOldest.itemId,
      firstNone,
      secondNone,
    ];

    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const numbered = await inboxPage(`workspaceId=${workspaceId}&page=${page}&pageSize=4`);
      expect(numbered).toMatchObject({
        total: 9,
        page,
        pageSize: 4,
        pageCount: 3,
        dueSoon: 2,
        missedTotal: 2,
      });
      seen.push(...numbered.items.map((entry) => entry.item.id));
    }
    expect(seen).toEqual(expected);
    // The same order as the unpaged inbox.
    const inbox = (await (
      await call(h, "GET", `/api/approvals?workspaceId=${workspaceId}`)
    ).json()) as ApprovalsInbox;
    expect(inbox.items.map((entry) => entry.item.id)).toEqual(expected);

    const first = await inboxPage(`workspaceId=${workspaceId}&pageSize=4`);
    expect(first.items.map((entry) => entry.deadlineAt)).toEqual([
      "2026-10-11T09:00:00.000Z",
      "2026-10-12T20:00:00.000Z",
      "2026-10-13T09:00:00.000Z",
      "2026-10-15T09:00:00.000Z",
    ]);
    expect(first.items[1]?.posts.map((entry) => entry.id)).toEqual([soonPost.id]);

    // A page past the end answers the last one.
    const clamped = await inboxPage(`workspaceId=${workspaceId}&page=99&pageSize=4`);
    expect(clamped.page).toBe(3);
    expect(clamped.items.map((entry) => entry.item.id)).toEqual([secondNone]);

    // Due soon follows the server clock.
    h.clock.set(new Date("2026-10-14T10:00:00.000Z"));
    expect((await inboxPage(`workspaceId=${workspaceId}`)).dueSoon).toBe(5);

    // Without a workspace, every workspace's items and missed posts.
    const everything = await inboxPage("pageSize=100");
    expect(everything.items.map((entry) => entry.item.id)).toContain(elsewhere.itemId);
    expect(everything).toMatchObject({ total: 10, missedTotal: 3 });

    // An empty workspace is one empty page.
    const empty = await inboxPage(`workspaceId=${await insertWorkspace(h)}&page=3`);
    expect(empty).toMatchObject({
      items: [],
      total: 0,
      page: 1,
      pageCount: 1,
      dueSoon: 0,
      missedTotal: 0,
    });
  });

  it("pages missed posts, the most recent first", async () => {
    const workspaceId = await insertWorkspace(h);
    const otherWorkspace = await insertWorkspace(h);
    const otherChannel = await insertChannel(h, otherWorkspace);
    const idea = await insertItem(h, { workspaceId, state: "idea" });
    const missed = async (scheduledAt: string, status: "missed" | "planned" = "missed") =>
      insertPost(h, {
        itemId: idea.itemId,
        // One open or missed post per item and channel.
        channelId: await insertChannel(h, workspaceId),
        scheduledAt: new Date(scheduledAt),
        status,
      });
    const oldest = await missed("2026-10-01T09:00:00.000Z");
    const sameA = await missed("2026-10-05T09:00:00.000Z");
    const sameB = await missed("2026-10-05T09:00:00.000Z");
    const newest = await missed("2026-10-09T09:00:00.000Z");
    await missed("2026-10-20T09:00:00.000Z", "planned");
    const otherIdea = await insertItem(h, { workspaceId: otherWorkspace, state: "idea" });
    const elsewhere = await insertPost(h, {
      itemId: otherIdea.itemId,
      channelId: otherChannel,
      scheduledAt: new Date("2026-10-10T09:00:00.000Z"),
      status: "missed",
    });

    const [laterId, earlierId] = [sameA.id, sameB.id].sort().reverse();
    const seen: string[] = [];
    for (const page of [1, 2]) {
      const numbered = await missedPage(`workspaceId=${workspaceId}&page=${page}&pageSize=2`);
      expect(numbered).toMatchObject({ total: 4, page, pageSize: 2, pageCount: 2 });
      expect(numbered.items.every((post) => post.status === "missed")).toBe(true);
      seen.push(...numbered.items.map((post) => post.id));
    }
    expect(seen).toEqual([newest.id, laterId, earlierId, oldest.id]);
    expect((await missedPage(`workspaceId=${workspaceId}&page=7&pageSize=2`)).page).toBe(2);

    const everything = await missedPage("");
    expect(everything.total).toBe(5);
    expect(everything.items[0]?.id).toBe(elsewhere.id);
  });

  it("needs a session and a valid query", async () => {
    expect((await send(h.t.app, "GET", "/api/approvals/pages")).status).toBe(401);
    expect((await send(h.t.app, "GET", "/api/approvals/missed/pages")).status).toBe(401);
    expect((await call(h, "GET", "/api/approvals/pages?workspaceId=nope")).status).toBe(400);
    expect((await call(h, "GET", "/api/approvals/pages?pageSize=0")).status).toBe(400);
    expect((await call(h, "GET", "/api/approvals/missed/pages?page=abc")).status).toBe(400);
  });
});
