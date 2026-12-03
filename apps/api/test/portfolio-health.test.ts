import { PORTFOLIO_HEALTH } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import {
  bucketsOf,
  calendarDaysBetween,
  type WorkspaceFacts,
  workspaceHealth,
} from "../src/modules/portfolio";

// The portfolio's health rules and date helpers, without a database.

const HOUR = 60 * 60_000;
const NOW = new Date("2026-12-03T16:00:00.000Z");
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);
const ahead = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

/** A planned workspace that posts, is scheduled a week ahead and has nothing waiting. */
function facts(overrides: Partial<WorkspaceFacts> = {}): WorkspaceFacts {
  return {
    workspaceId: "w1",
    archived: false,
    now: NOW,
    channels: { total: 2, reauth: [] },
    published: { allTime: 40, lastAt: ago(20), inPostingWindow: 12, last7d: 6 },
    lead: { posts: 6, medianHours: 120 },
    open: { posts: 8, until: ahead(7 * 24) },
    runwayDays: 7,
    pipeline: { open: 20, ideas: 12, approved: 0, review: 0 },
    failed: { count: 0, first: null },
    missed: { count: 0, first: null },
    review: { first: null },
    failedSteps: { count: 0, first: null },
    ...overrides,
  };
}

const kinds = (result: ReturnType<typeof workspaceHealth>) =>
  result.tasks.map(
    (task) => `${task.kind}:${task.severity}${task.variant ? `:${task.variant}` : ""}`,
  );

describe("workspaceHealth", () => {
  it("is on track when posting with runway and nothing waiting", () => {
    const result = workspaceHealth(facts());
    expect(result).toEqual({ mode: "planned", health: "on_track", tasks: [] });
  });

  it("is archived without tasks", () => {
    expect(workspaceHealth(facts({ archived: true }))).toMatchObject({
      health: "archived",
      tasks: [],
    });
  });

  it("is not set up without a channel, or with nothing made or posted", () => {
    const noChannel = workspaceHealth(facts({ channels: { total: 0, reauth: [] } }));
    expect(noChannel.health).toBe("not_set_up");
    expect(kinds(noChannel)).toEqual(["no-channel:info"]);

    const empty = workspaceHealth(
      facts({
        published: { allTime: 0, lastAt: null, inPostingWindow: 0, last7d: 0 },
        open: { posts: 0, until: null },
        runwayDays: null,
        pipeline: { open: 0, ideas: 0, approved: 0, review: 0 },
      }),
    );
    expect(empty.health).toBe("not_set_up");
    expect(kinds(empty)).toEqual(["no-content:info"]);
  });

  it("is at risk when a posting, planned workspace has nothing scheduled", () => {
    const result = workspaceHealth(
      facts({
        open: { posts: 0, until: null },
        runwayDays: null,
        pipeline: { open: 10, ideas: 8, approved: 3, review: 0 },
      }),
    );
    expect(result.health).toBe("at_risk");
    expect(kinds(result)).toEqual(["runway:critical:empty"]);
    expect(result.tasks[0]?.subject.approvedReady).toBe(3);
  });

  it("needs attention when the schedule runs out within the low threshold", () => {
    const low = workspaceHealth(
      facts({ open: { posts: 4, until: ahead(30) }, runwayDays: PORTFOLIO_HEALTH.runwayLowDays }),
    );
    expect(low.health).toBe("attention");
    expect(kinds(low)).toEqual(["runway:warning:low"]);

    const enough = workspaceHealth(facts({ runwayDays: PORTFOLIO_HEALTH.runwayLowDays + 1 }));
    expect(enough.health).toBe("on_track");
  });

  it("leaves a workspace that stopped posting alone about its runway and ideas", () => {
    const result = workspaceHealth(
      facts({
        published: { allTime: 40, lastAt: ago(24 * 60), inPostingWindow: 0, last7d: 0 },
        open: { posts: 0, until: null },
        runwayDays: null,
        pipeline: { open: 2, ideas: 1, approved: 0, review: 0 },
      }),
    );
    expect(result.health).toBe("on_track");
  });

  it("judges a just-in-time workspace by how long since it last posted", () => {
    const lead = { posts: PORTFOLIO_HEALTH.justInTimePosts, medianHours: 0.5 };
    const open = { posts: 0, until: null };
    const fresh = workspaceHealth(facts({ lead, open, runwayDays: null }));
    expect(fresh).toMatchObject({ mode: "just_in_time", health: "on_track" });

    const slowing = workspaceHealth(
      facts({
        lead,
        open,
        runwayDays: null,
        published: { allTime: 40, lastAt: ago(30), inPostingWindow: 12, last7d: 6 },
      }),
    );
    expect(kinds(slowing)).toEqual(["runway:warning:slowing"]);
    expect(slowing.tasks[0]?.count).toBe(30);

    const stalled = workspaceHealth(
      facts({
        lead,
        open,
        runwayDays: null,
        published: { allTime: 40, lastAt: ago(75), inPostingWindow: 12, last7d: 2 },
      }),
    );
    expect(stalled.health).toBe("at_risk");
    expect(kinds(stalled)).toEqual(["runway:critical:stalled"]);
  });

  it("needs enough posts with a short lead to count as just in time", () => {
    const few = workspaceHealth(facts({ lead: { posts: 9, medianHours: 0.5 } }));
    expect(few.mode).toBe("planned");
    const slow = workspaceHealth(facts({ lead: { posts: 30, medianHours: 6 } }));
    expect(slow.mode).toBe("planned");
  });

  it("rates failed posts by count and by share of the week's attempts", () => {
    const first = {
      title: "Tank",
      at: ago(5),
      platform: "instagram" as const,
      error: "Application request limit reached",
    };
    const one = workspaceHealth(
      facts({
        failed: { count: 1, first },
        published: { allTime: 40, lastAt: ago(5), inPostingWindow: 30, last7d: 20 },
      }),
    );
    expect(kinds(one)).toEqual(["failed-posts:warning"]);
    expect(one.tasks[0]?.subject).toMatchObject({
      itemTitle: "Tank",
      platform: "instagram",
      error: "Application request limit reached",
    });

    const share = workspaceHealth(
      facts({
        failed: { count: 2, first },
        published: { allTime: 40, lastAt: ago(5), inPostingWindow: 30, last7d: 4 },
      }),
    );
    expect(kinds(share)).toEqual(["failed-posts:critical"]);

    const many = workspaceHealth(
      facts({
        failed: { count: PORTFOLIO_HEALTH.failedMany, first },
        published: { allTime: 400, lastAt: ago(5), inPostingWindow: 300, last7d: 200 },
      }),
    );
    expect(kinds(many)).toEqual(["failed-posts:critical"]);
  });

  it("raises reconnects, missed posts, approvals, failed steps and a low idea count", () => {
    const result = workspaceHealth(
      facts({
        channels: {
          total: 3,
          reauth: [
            { id: "c1", name: "Unfolded", platform: "instagram", blocking: false },
            { id: "c2", name: "Unfolded FB", platform: "facebook", blocking: true },
          ],
        },
        missed: { count: 2, first: { title: "Toast", at: ago(3) } },
        review: { first: { title: "Fog", at: ahead(10) } },
        failedSteps: {
          count: 1,
          first: { title: "Radar", at: null, stepKey: "render" },
        },
        pipeline: { open: 6, ideas: PORTFOLIO_HEALTH.ideasLow - 1, approved: 0, review: 6 },
      }),
    );
    expect(result.health).toBe("at_risk");
    expect(kinds(result)).toEqual([
      "missed:critical",
      "reconnect:critical",
      "reconnect:warning",
      "approvals:warning",
      "production:warning",
      "ideas-low:warning",
    ]);
    expect(result.tasks.map((task) => task.id)).toContain("w1:reconnect:c2");
    expect(result.tasks.find((task) => task.kind === "approvals")?.subject.itemTitle).toBe("Fog");
  });
});

describe("calendarDaysBetween", () => {
  it("counts calendar days in the workspace's zone", () => {
    const now = new Date("2026-12-03T20:00:00.000Z");
    // 01:30 on 4 December in Colombo, still 3 December in UTC.
    expect(calendarDaysBetween(now, now, "Asia/Colombo")).toBe(0);
    expect(calendarDaysBetween(now, new Date("2026-12-05T14:30:00.000Z"), "UTC")).toBe(2);
    expect(calendarDaysBetween(now, new Date("2026-12-05T14:30:00.000Z"), "Asia/Colombo")).toBe(1);
  });
});

describe("bucketsOf", () => {
  it("buckets a month by day", () => {
    const { granularity, buckets, bucketOf } = bucketsOf(
      new Date("2026-11-04T00:00:00.000Z"),
      new Date("2026-12-04T00:00:00.000Z"),
    );
    expect(granularity).toBe("day");
    expect(buckets).toHaveLength(30);
    expect(buckets[0]).toBe("2026-11-04");
    expect(buckets.at(-1)).toBe("2026-12-03");
    expect(bucketOf(Date.parse("2026-11-05T23:59:00.000Z"))).toBe(1);
  });

  it("buckets a quarter by week from Monday", () => {
    const { granularity, buckets, bucketOf } = bucketsOf(
      new Date("2026-09-05T00:00:00.000Z"),
      new Date("2026-12-04T00:00:00.000Z"),
    );
    expect(granularity).toBe("week");
    expect(buckets[0]).toBe("2026-08-31");
    expect(buckets.at(-1)).toBe("2026-11-30");
    expect(bucketOf(Date.parse("2026-12-03T10:00:00.000Z"))).toBe(buckets.length - 1);
  });
});
