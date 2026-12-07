import { jobs, researchAccounts, researchTasks, researchVideos } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpError } from "../src/lib/errors";
import type { BusinessDiscoveryResult, DiscoveredMedia } from "../src/lib/meta-graph";
import type { InstagramLookup } from "../src/modules/competitors/discovery";
import { type ResearchHarness, researchHarness } from "./research-support";

let testDb: TestDb;
let h: ResearchHarness;
/** What the fake Business Discovery answers next: a result or an error. */
let next: BusinessDiscoveryResult | HttpError;
const asked: string[] = [];

function media(id: string, overrides: Partial<DiscoveredMedia> = {}): DiscoveredMedia {
  return {
    id,
    mediaType: "VIDEO",
    mediaProductType: "REELS",
    caption: `Reel ${id}`,
    likeCount: 100,
    commentsCount: 4,
    viewCount: 2_000,
    timestamp: "2026-12-01T10:00:00+0000",
    permalink: `https://www.instagram.com/reel/C${id}/`,
    pictureUrl: null,
    ...overrides,
  };
}

beforeAll(async () => {
  testDb = await createTestDb();
  h = await researchHarness(testDb.db, {
    overrides: {
      instagramLookup: async (_deps, input): Promise<InstagramLookup> => {
        asked.push(input.handle);
        if (next instanceof HttpError) throw next;
        return { result: next, channelId: "channel" };
      },
    },
  });
});

afterAll(async () => {
  await testDb.drop();
});

async function instagramPage(handle: string) {
  const added = await h.research.pages.add(
    h.workspaceId,
    { input: `https://www.instagram.com/${handle}/` },
    h.actor,
  );
  if (added === null) throw new Error("no page");
  return added.page;
}

describe("listing an Instagram page through the official API", () => {
  it("stores the account and its posts as an official listing", async () => {
    const page = await instagramPage("interestingengineering");
    // Adding the page defers its own first listing. Let it settle before this test's listing,
    // or the breakout extraction that follows it can race the assertions below.
    await h.research.idle();
    next = {
      username: "interestingengineering",
      name: "Interesting Engineering",
      followersCount: 5_100_000,
      mediaCount: 21_000,
      viewCounts: true,
      profilePictureUrl: null,
      media: [
        media("1"),
        media("2", { viewCount: 6_000 }),
        media("3", { mediaType: "IMAGE", mediaProductType: "FEED", viewCount: null }),
        media("4", {
          mediaType: "CAROUSEL_ALBUM",
          mediaProductType: "FEED",
          permalink: "https://www.instagram.com/p/C4/",
        }),
        media("5", { permalink: null }),
      ],
    };
    const outcome = await h.research.listings.official(page.id);
    expect(outcome).toMatchObject({ kind: "listed", stored: { created: 4 } });
    expect(asked.at(-1)).toBe("interestingengineering");

    const [account] = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, page.id));
    expect(account).toMatchObject({
      displayName: "Interesting Engineering",
      followers: 5_100_000,
      postsCount: 21_000,
      listSource: "official_api",
      listStrategy: "business_discovery",
      listLimits: [],
      lastListedDeviceId: null,
    });
    const posts = await testDb.db
      .select()
      .from(researchVideos)
      .where(eq(researchVideos.accountId, page.id))
      .orderBy(asc(researchVideos.externalId));
    expect(
      posts.map((post) => [post.externalId, post.kind, post.extractStatus, post.source]),
    ).toEqual([
      ["C1", "reel", "none", "business_discovery"],
      ["C2", "reel", "none", "business_discovery"],
      ["C3", "image", "skipped", "business_discovery"],
      ["C4", "carousel", "none", "business_discovery"],
    ]);
    expect(posts[0]?.postedAt?.toISOString()).toBe("2026-12-01T10:00:00.000Z");
  });

  it("says when Instagram did not share views", async () => {
    const page = await instagramPage("noviews");
    next = {
      username: "noviews",
      name: null,
      followersCount: 10,
      mediaCount: 1,
      viewCounts: false,
      profilePictureUrl: null,
      media: [media("9", { viewCount: null })],
    };
    await h.research.listings.official(page.id);
    const [account] = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, page.id));
    expect(account?.listLimits).toEqual(["No views: Instagram did not share them"]);
  });

  it("falls back to a studio Mac for a personal account or without a token", async () => {
    const page = await instagramPage("personal.account");
    next = new HttpError(
      422,
      "not_professional_account",
      "Instagram only shares business accounts.",
    );
    expect(await h.research.listings.official(page.id)).toMatchObject({
      kind: "fallback",
      reason: "not_professional_account",
    });
    next = new HttpError(422, "no_instagram_channel", "Connect an Instagram account.");
    expect(await h.research.listings.official(page.id)).toMatchObject({
      kind: "fallback",
      reason: "no_instagram_channel",
    });
    const [account] = await testDb.db
      .select()
      .from(researchAccounts)
      .where(eq(researchAccounts.id, page.id));
    expect(account).toMatchObject({ listSource: null, lastListedAt: null });
  });

  it("never asks the official API about other platforms", async () => {
    const added = await h.research.pages.add(
      h.workspaceId,
      { input: "https://www.tiktok.com/@notinstagram" },
      h.actor,
    );
    const before = asked.length;
    expect(await h.research.listings.official(added?.page.id ?? "")).toMatchObject({
      kind: "fallback",
      reason: "not_instagram",
    });
    expect(asked).toHaveLength(before);
  });

  it("ends a page's first listing on the server when Instagram answers", async () => {
    next = {
      username: "served",
      name: "Served",
      followersCount: 1,
      mediaCount: 1,
      viewCounts: true,
      profilePictureUrl: null,
      media: [media("20")],
    };
    const page = await instagramPage("served.officially");
    await h.research.idle();
    const [task] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.accountId, page.id));
    expect(task).toMatchObject({ kind: "list", status: "succeeded", jobId: null, deviceId: null });
    expect(task?.finishedAt).toBeInstanceOf(Date);
  });

  it("queues an agent listing when Instagram refuses, saying why", async () => {
    next = new HttpError(
      422,
      "not_professional_account",
      "Instagram only shares business accounts.",
    );
    const page = await instagramPage("refused.officially");
    await h.research.idle();
    const [task] = await testDb.db
      .select()
      .from(researchTasks)
      .where(eq(researchTasks.accountId, page.id));
    expect(task).toMatchObject({
      status: "queued",
      warnings: [
        { code: "official_unavailable", message: "Instagram only shares business accounts." },
      ],
    });
    const [job] = await testDb.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, task?.jobId ?? ""));
    expect(job?.payload).toMatchObject({
      tool: "cm.research.page",
      target: { kind: "profile", platform: "instagram", handle: "refused.officially" },
    });
  });
});
