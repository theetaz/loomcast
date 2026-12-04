import { describe, expect, it } from "vitest";
import { z } from "zod";
import { kbTools, RESEARCH_FRAME_LIMITS, researchTools } from "../src";
import { ids } from "./fixtures";
import { postIntel, profileListing, researchIds } from "./research-fixtures";

const sha = "a".repeat(64);

describe("research mcp tools", () => {
  it("keep the scopes of section 9b", () => {
    const scopes = Object.fromEntries(
      Object.values(researchTools).map((tool) => [tool.name, `${tool.scope}/${tool.jobTokens}`]),
    );
    expect(scopes).toMatchObject({
      "research.add_page": "mcp:write/deny",
      "research.scan_page": "mcp:write/deny",
      "research.extract_posts": "mcp:write/allow",
      "research.get_page": "mcp:read/allow",
      "research.list_pages": "mcp:read/allow",
      "research.search_posts": "mcp:read/allow",
      "research.get_post": "mcp:read/allow",
      "research.page_schedule": "mcp:read/allow",
      "research.get_task": "mcp:read/allow",
      "research.usage": "mcp:read/allow",
      "research.ingest_listing": "mcp:write/allow",
      "research.ingest_intel": "mcp:write/allow",
      "research.put_frames": "mcp:write/allow",
      "research.finalize_frames": "mcp:write/allow",
      "research.set_niche": "mcp:admin/deny",
      // The phase 1 tools stay as they were, so `cm research push` keeps working.
      "research.track_account": "mcp:admin/deny",
      "research.list_accounts": "mcp:read/allow",
      "research.add_videos": "mcp:admin/deny",
      "research.tag_video": "mcp:admin/deny",
      "research.list_videos": "mcp:read/allow",
      "research.top_topics": "mcp:read/allow",
    });
  });

  it("take a listing and an intel for a task", () => {
    const listing = researchTools["research.ingest_listing"].input;
    expect(listing.safeParse({ taskId: researchIds.task, listing: profileListing() }).success).toBe(
      true,
    );
    expect(listing.safeParse({ listing: profileListing() }).success).toBe(false);
    const intel = researchTools["research.ingest_intel"].input;
    expect(intel.safeParse({ taskId: researchIds.task, intel: postIntel() }).success).toBe(true);
    expect(
      intel.safeParse({ taskId: researchIds.task, intel: { ...postIntel(), intelVersion: 2 } })
        .success,
    ).toBe(false);
  });

  it("refuse a sprite or a cover over its cap", () => {
    const put = researchTools["research.put_frames"].input;
    const frame = {
      taskId: researchIds.task,
      frame: "sprite",
      mime: "image/webp",
      bytes: RESEARCH_FRAME_LIMITS.spriteBytes,
      sha256: sha,
      width: 1920,
      height: 1136,
    };
    expect(put.safeParse(frame).success).toBe(true);
    expect(put.safeParse({ ...frame, bytes: RESEARCH_FRAME_LIMITS.spriteBytes + 1 }).success).toBe(
      false,
    );
    const cover = { ...frame, frame: "cover", bytes: RESEARCH_FRAME_LIMITS.coverBytes + 1 };
    expect(put.safeParse(cover).error?.issues.map((issue) => issue.path.join("."))).toEqual([
      "bytes",
    ]);
    expect(put.safeParse({ ...frame, mime: "image/png" }).success).toBe(false);
    const finalize = researchTools["research.finalize_frames"].input;
    expect(finalize.safeParse({ taskId: researchIds.task, assetIds: [ids.asset] }).success).toBe(
      true,
    );
    expect(
      finalize.safeParse({ taskId: researchIds.task, assetIds: [ids.asset, ids.asset] }).success,
    ).toBe(false);
  });

  it("mark a post's intel as untrusted and bound the task wait", () => {
    const shape = z.toJSONSchema(researchTools["research.get_post"].output) as {
      properties: Record<string, { const?: unknown }>;
    };
    expect(shape.properties.untrusted?.const).toBe(true);
    const wait = researchTools["research.get_task"].input;
    expect(wait.safeParse({ taskId: researchIds.task, waitSeconds: 50 }).success).toBe(true);
    expect(wait.safeParse({ taskId: researchIds.task, waitSeconds: 51 }).success).toBe(false);
  });

  it("extract at most 20 posts and scan with the page's defaults", () => {
    const extract = researchTools["research.extract_posts"].input;
    expect(extract.safeParse({ videoIds: Array(21).fill(ids.post) }).success).toBe(false);
    expect(researchTools["research.scan_page"].input.parse({ pageId: researchIds.page })).toEqual({
      pageId: researchIds.page,
      topN: 8,
      depth: "full",
    });
  });

  it("let kb.search include research posts", () => {
    const { input, output } = kbTools["kb.search"];
    expect(input.safeParse({ query: "tunnel", include: ["research"] }).success).toBe(true);
    expect(input.safeParse({ query: "tunnel", include: ["graph"] }).success).toBe(false);
    const hit = {
      kind: "research_post",
      videoId: researchIds.post,
      workspaceId: ids.workspace,
      platform: "tiktok",
      handle: "mildly.elsewhere",
      title: "@mildly.elsewhere · How a hole becomes a tunnel",
      snippet: "a \u0002tunnel\u0003",
      outlierScore: 47.1,
      path: `/research/posts/${researchIds.post}`,
      score: 0.4,
    };
    expect(output.parse({ hits: [], research: [hit] })).toEqual({ hits: [], research: [hit] });
    expect(output.parse({ hits: [] })).toEqual({ hits: [] });
  });
});
