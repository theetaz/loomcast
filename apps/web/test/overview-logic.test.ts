import type { ContentProgress, Device, PostStatus } from "@loomcast/contracts";
import { completeSteps, progressStage } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { inProduction, openProgress, summaryGroups } from "../src/features/production/summary";
import { attentionEntries } from "../src/features/workspace/overview/attention";
import { dailySeries } from "../src/features/workspace/overview/PerformanceCard";
import {
  dayRange,
  greeting,
  nextPost,
  todayCounts,
  todaySentence,
  todayTiles,
  todayWindow,
} from "../src/features/workspace/overview/today";
import { activityByWorkspace, activityStatus } from "../src/features/workspaces/activity";
import { mockChannel, mockPost } from "../src/mocks/calendar";
import { mockContentItem } from "../src/mocks/content";

const WORKSPACE = "00000000-0000-4000-8000-000000000001";
const ZONE = "Asia/Colombo"; // UTC+05:30

const item = (title: string, state: "approved" | "review" = "approved") =>
  mockContentItem({ workspaceId: WORKSPACE, title, state }).item;
const facebook = mockChannel({ workspaceId: WORKSPACE, platform: "facebook", displayName: "Page" });
const instagram = mockChannel({ workspaceId: WORKSPACE, platform: "instagram", displayName: "IG" });

function post(
  title: string,
  scheduledAt: string,
  status: PostStatus = "queued",
  options: {
    channel?: typeof facebook;
    state?: "approved" | "review";
    of?: ReturnType<typeof item>;
  } = {},
) {
  return mockPost({
    item: options.of ?? item(title, options.state),
    channel: options.channel ?? facebook,
    scheduledAt,
    status,
  });
}

describe("today on the overview", () => {
  it("covers the local day in the workspace's zone", () => {
    expect(dayRange("2026-11-29", ZONE)).toEqual({
      from: "2026-11-28T18:30:00.000Z",
      to: "2026-11-29T18:30:00.000Z",
    });
    expect(dayRange("2026-11-29", ZONE, 7).to).toBe("2026-12-06T18:30:00.000Z");
  });

  it("puts one item's posts at the same time on one tile and leaves out other days and cancelled posts", () => {
    const carrier = item("Build an aircraft carrier");
    const tiles = todayTiles(
      [
        post("x", "2026-11-29T15:30:00.000Z", "queued", { of: carrier, channel: instagram }),
        post("x", "2026-11-29T15:30:00.000Z", "queued", { of: carrier }),
        post("Gallery", "2026-11-29T01:00:00.000Z", "published"),
        post("Yesterday", "2026-11-28T18:00:00.000Z", "published"),
        post("Withdrawn", "2026-11-29T10:00:00.000Z", "cancelled"),
      ],
      "2026-11-29",
      ZONE,
    );
    expect(tiles.map((tile) => [tile.time, tile.title, tile.platforms, tile.state])).toEqual([
      ["06:30", "Gallery", ["facebook"], "published"],
      ["21:00", "Build an aircraft carrier", ["facebook", "instagram"], "scheduled"],
    ]);
  });

  it("says a planned post's item still needs review, and failures win", () => {
    const tiles = todayTiles(
      [
        post("Waiting", "2026-11-29T05:00:00.000Z", "planned", { state: "review" }),
        post("Unapproved", "2026-11-29T06:00:00.000Z", "planned"),
        post("Broke", "2026-11-29T07:00:00.000Z", "failed"),
        post("Missed", "2026-11-29T08:00:00.000Z", "missed"),
      ],
      "2026-11-29",
      ZONE,
    );
    expect(tiles.map((tile) => tile.state)).toEqual(["review", "planned", "failed", "failed"]);
    expect(todayCounts(tiles)).toEqual({ published: 0, scheduled: 0, waiting: 2, failed: 2 });
  });

  it("keeps now in view on a busy day", () => {
    const tiles = todayTiles(
      Array.from({ length: 10 }, (_, hour) =>
        post(`Post ${hour}`, `2026-11-29T${String(hour).padStart(2, "0")}:00:00.000Z`, "queued"),
      ),
      "2026-11-29",
      "UTC",
    );
    const window = todayWindow(tiles, Date.parse("2026-11-29T05:30:00.000Z"), 6);
    expect(window.shown.map((tile) => tile.title)).toEqual([
      "Post 4",
      "Post 5",
      "Post 6",
      "Post 7",
      "Post 8",
      "Post 9",
    ]);
    expect(window.nowIndex).toBe(2);
    expect(window.hidden).toBe(4);
    // Late in the day the window ends with the last post and "now" after it.
    const late = todayWindow(tiles, Date.parse("2026-11-29T23:00:00.000Z"), 6);
    expect(late.shown.at(-1)?.title).toBe("Post 9");
    expect(late.nowIndex).toBe(6);
  });

  it("sums the day up in words", () => {
    const tiles = todayTiles(
      [
        post("A", "2026-11-29T01:00:00.000Z", "published"),
        post("B", "2026-11-29T02:00:00.000Z", "queued"),
        post("C", "2026-11-29T03:00:00.000Z", "queued"),
      ],
      "2026-11-29",
      "UTC",
    );
    expect(todaySentence(tiles)).toBe("Three posts today, one already out.");
    expect(todaySentence([])).toBe("Nothing is planned for today.");
    expect(greeting(8)).toBe("Good morning");
    expect(greeting(14)).toBe("Good afternoon");
    expect(greeting(20)).toBe("Good evening");
  });

  it("finds the next open post after now", () => {
    const now = Date.parse("2026-11-29T12:00:00.000Z");
    const next = nextPost(
      [
        post("Past", "2026-11-29T11:00:00.000Z", "queued"),
        post("Later", "2026-12-02T09:00:00.000Z", "queued"),
        post("Soon", "2026-11-30T09:00:00.000Z", "planned"),
        post("Gone", "2026-11-30T08:00:00.000Z", "cancelled"),
      ],
      now,
    );
    expect(next?.item.title).toBe("Soon");
  });
});

describe("needs attention", () => {
  const now = Date.parse("2026-11-29T12:00:00.000Z");
  const device = (online: boolean): Device => ({
    id: "00000000-0000-4000-8000-0000000000d1",
    name: "MacBook Pro (studio)",
    platform: "darwin-arm64",
    agentVersion: "0.1.0",
    online,
    lastSeenAt: "2026-11-27T12:00:00.000Z",
    createdAt: "2026-11-01T00:00:00.000Z",
    revokedAt: null,
  });

  it("lists only the signals that are there, most urgent first", () => {
    const review = item("Toast lands butter side down", "review");
    const entries = attentionEntries({
      approvals: { items: [{ item: review, deadlineAt: null, posts: [] }], missed: [] },
      posts: [post("Broke", "2026-11-29T07:00:00.000Z", "failed")],
      channels: [{ ...instagram, status: "needs_reauth" }, facebook],
      devices: [device(false)],
      progress: [],
      now,
    });
    expect(entries.map((entry) => [entry.kind, entry.target])).toEqual([
      ["failed-posts", "calendar"],
      ["approvals", "approvals"],
      ["studio", "devices"],
      ["reconnect", "channels"],
    ]);
    expect(entries[1]?.title).toBe("Review 1 item");
    expect(entries[1]?.thumbs?.map((thumb) => thumb.itemId)).toEqual([review.id]);
    expect(entries[2]?.text).toBe(
      "MacBook Pro (studio) was last seen 2 days ago. Production jobs wait until it reconnects.",
    );
    expect(entries[3]?.title).toBe("Reconnect IG");
  });

  it("is empty when everything is fine, and asks for a channel when there is none", () => {
    expect(
      attentionEntries({
        approvals: { items: [], missed: [] },
        posts: [],
        channels: [facebook],
        devices: [device(true)],
        progress: [],
        now,
      }),
    ).toEqual([]);
    expect(attentionEntries({ channels: [], now }).map((entry) => entry.kind)).toEqual([
      "no-channel",
    ]);
    // An unpaired studio is a setup choice, not a problem.
    expect(attentionEntries({ devices: [], now })).toEqual([]);
  });
});

describe("production summary", () => {
  const at = "2026-11-24T10:00:00.000Z";
  function progress(
    itemId: string,
    steps: Parameters<typeof completeSteps>[0],
    itemState: ContentProgress["itemState"] = "idea",
  ): ContentProgress {
    const complete = completeSteps(steps);
    return {
      itemId,
      workspaceId: WORKSPACE,
      title: itemId,
      itemState,
      source: "content-machine",
      path: `brands/x/content/${itemId}`,
      style: null,
      steps: complete,
      checks: [],
      previewAssetId: null,
      revision: 1,
      inferred: false,
      ...progressStage(complete),
      reportedAt: itemId === "voice" ? "2026-11-25T10:00:00.000Z" : at,
      updatedAt: at,
    };
  }
  const step = (
    key: "idea" | "script" | "voice" | "published",
    status: "done" | "active" | "failed",
  ) => ({
    key,
    status,
    skill: null,
    tool: null,
    startedAt: null,
    finishedAt: null,
    note: null,
    error: null,
  });

  it("folds the steps into groups and lists what is being made, failures first", () => {
    const items = openProgress([
      progress("idea", [step("idea", "done")]),
      progress("script", [step("script", "failed")]),
      progress("voice", [step("voice", "active")]),
      progress("done", [step("published", "done")], "published"),
      progress("archived", [step("idea", "done")], "archived"),
    ]);
    expect(items.map((entry) => entry.itemId)).toEqual(["idea", "script", "voice"]);
    expect(
      Object.fromEntries(summaryGroups(items).map((group) => [group.key, group.count])),
    ).toEqual({ ideas: 1, writing: 1, building: 1, checks: 0, ready: 0, scheduled: 0 });
    expect(inProduction(items).map((entry) => entry.itemId)).toEqual(["script", "voice"]);
  });
});

describe("last 30 days", () => {
  it("sums platforms per day and fills days without posts", () => {
    expect(
      dailySeries(
        {
          from: "2026-11-01T00:00:00.000Z",
          to: "2026-11-04T00:00:00.000Z",
          daily: [
            { date: "2026-11-01", platform: "facebook", posts: 1, views: 10 },
            { date: "2026-11-01", platform: "instagram", posts: 2, views: 5 },
            { date: "2026-11-03", platform: "facebook", posts: 1, views: 7 },
          ],
        },
        (day) => day.views,
      ),
    ).toEqual([15, 0, 7]);
  });
});

describe("workspace list activity", () => {
  it("finds each workspace's next post, its open posts and what waits for review", () => {
    const now = Date.parse("2026-11-29T12:00:00.000Z");
    const review = item("Waiting", "review");
    const map = activityByWorkspace(
      [
        post("Past", "2026-11-29T09:00:00.000Z", "queued"),
        post("Later", "2026-12-01T09:00:00.000Z", "queued"),
        post("Next", "2026-11-30T09:00:00.000Z", "planned"),
        post("Out", "2026-11-30T10:00:00.000Z", "published"),
      ],
      { items: [{ item: review, deadlineAt: null, posts: [] }], missed: [] },
      now,
    );
    const activity = map.get(WORKSPACE);
    expect(activity?.next?.item.title).toBe("Next");
    expect(activity?.upcoming).toBe(2);
    expect(activity?.toReview).toBe(1);
    expect(activity && activityStatus(activity)).toEqual({ tone: "amber", label: "1 to review" });
    expect(activityStatus({ next: null, upcoming: 0, toReview: 0 }).label).toBe("Nothing planned");
  });
});
