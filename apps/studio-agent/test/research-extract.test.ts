import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PostIntelSchema, type ResearchRunPayload } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { ids } from "./helpers";
import { jobContext } from "./production-fakes";
import {
  argvOf,
  EXTRACT_URL,
  extractItem,
  failureOf,
  researchHandlerFor,
  researchPlatform,
  researchSetup,
  TASK,
  webp,
  write,
} from "./research-fakes";

// `research.run` with `cm.extract` against a fake `cm` that prints Content Machine's golden
// `extract.v1.json` and a fake platform and object store.

function extractPayload(overrides: Partial<ResearchRunPayload> = {}): ResearchRunPayload {
  return {
    workspaceId: ids.workspace,
    taskId: TASK,
    tool: "cm.extract",
    args: { depth: "full", maxDurationS: 900 },
    target: { kind: "url", url: EXTRACT_URL },
    ...overrides,
  };
}

describe("research.run: extract a post", () => {
  it("extracts with cm, sends the intel, then the cover and the sprite, and completes", async () => {
    const s = researchSetup();
    extractItem(s);
    const fake = researchPlatform();
    const { handler, requests } = await researchHandlerFor(s, fake);
    const { ctx, events } = jobContext("research.run", extractPayload());
    const result = await handler(ctx);

    expect(argvOf(s, "extract")).toEqual([
      "extract",
      "--depth=full",
      "--max-duration=900",
      "--cleanup=all",
      "--json",
      "--progress",
      "ndjson",
      "--",
      EXTRACT_URL,
    ]);
    expect(fake.calls.map((call) => call.tool)).toEqual([
      "research.ingest_intel",
      "research.put_frames",
      "research.put_frames",
      "research.finalize_frames",
    ]);
    const intel = fake.intel[0]?.intel;
    expect(fake.intel[0]?.taskId).toBe(TASK);
    expect(PostIntelSchema.safeParse(intel).success).toBe(true);
    expect(intel?.source).toMatchObject({ platform: "tiktok", externalId: "7301234567890" });
    expect(intel?.warnings).toEqual([{ code: "stems_failed", message: "stems failed" }]);

    const puts = fake.calls.filter((call) => call.tool === "research.put_frames");
    expect(puts.map((call) => call.input)).toEqual([
      expect.objectContaining({
        taskId: TASK,
        frame: "cover",
        mime: "image/webp",
        bytes: 6_200,
        width: 320,
        height: 570,
      }),
      expect.objectContaining({ frame: "sprite", bytes: 193_800, width: 1920, height: 1140 }),
    ]);
    expect(requests.filter((request) => request.method === "PUT").map((r) => r.bytes)).toEqual([
      6_200, 193_800,
    ]);
    const finalized = fake.calls.at(-1)?.input as { taskId: string; assetIds: string[] };
    expect(finalized.taskId).toBe(TASK);
    expect(finalized.assetIds).toHaveLength(2);

    expect(result.summary).toBe("Extracted the post at full depth: 14 shots, 2 frames stored.");
    expect(result.data).toMatchObject({
      videoId: expect.any(String),
      intelWritten: true,
      depth: "full",
      shots: 14,
      frames: 2,
      durationMs: 20_800,
      cmItem: "library/tiktok/blendmaker/7301234567890",
    });
    expect(result.warnings).toEqual([{ code: "stems_failed", message: "stems failed" }]);
    expect(events).toContainEqual({ kind: "status", data: { state: "sending intel" } });
  });

  it("uploads nothing twice when the job runs again", async () => {
    const s = researchSetup();
    extractItem(s);
    const fake = researchPlatform();
    const { handler, requests } = await researchHandlerFor(s, fake);
    await handler(jobContext("research.run", extractPayload()).ctx);
    const putsBefore = requests.filter((request) => request.method === "PUT").length;
    extractItem(s);
    const again = await handler(jobContext("research.run", extractPayload()).ctx);
    expect(requests.filter((request) => request.method === "PUT")).toHaveLength(putsBefore);
    expect(fake.intel).toHaveLength(1);
    expect(again.data).toMatchObject({ intelWritten: false, frames: 2 });
  });

  it("keeps the cover and warns when the frames budget refuses the sprite", async () => {
    const s = researchSetup();
    extractItem(s);
    const fake = researchPlatform();
    fake.framesBudgetFull = true;
    const { handler } = await researchHandlerFor(s, fake);
    const result = await handler(jobContext("research.run", extractPayload()).ctx);
    const finalized = fake.calls.at(-1)?.input as { assetIds: string[] };
    expect(finalized.assetIds).toHaveLength(1);
    expect(result.data).toMatchObject({ frames: 1 });
    expect(result.warnings.map((warning) => warning.code)).toEqual([
      "stems_failed",
      "sprite_skipped",
    ]);
  });

  it("leaves out a frame over its cap with a warning", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    write(join(item, "intel", "cover.webp"), webp(320, 570, 50_000));
    const fake = researchPlatform();
    const { handler } = await researchHandlerFor(s, fake);
    const result = await handler(jobContext("research.run", extractPayload()).ctx);
    const puts = fake.calls.filter((call) => call.tool === "research.put_frames");
    expect(puts.map((call) => (call.input as { frame: string }).frame)).toEqual(["sprite"]);
    expect(result.warnings).toContainEqual({
      code: "cover_skipped",
      message: "The cover is 50000 bytes; at most 40960 are stored.",
    });
  });

  it("fails the job when a frame resolves outside the library", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    const outside = join(s.base, "outside");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "secret.webp"), webp(320, 570));
    const sprite = join(item, "intel", "keyframes.webp");
    rmSync(sprite);
    symlinkSync(join(outside, "secret.webp"), sprite);
    const fake = researchPlatform();
    const { handler } = await researchHandlerFor(s, fake);
    const failure = await failureOf(handler(jobContext("research.run", extractPayload()).ctx));
    expect(failure.code).toBe("cm_failed");
    expect(fake.calls.filter((call) => call.tool === "research.put_frames")).toHaveLength(0);
  });

  it("fails with cm's error kind for a post it cannot extract", async () => {
    for (const kind of ["too_long", "unsupported_link", "login_required", "engine_missing"]) {
      const s = researchSetup();
      write(
        join(s.base, "result-extract.json"),
        JSON.stringify({ ok: false, error: { kind, message: `cm: ${kind}` } }),
      );
      write(join(s.base, "exit-extract"), "1");
      const fake = researchPlatform();
      const { handler, registry } = await researchHandlerFor(s, fake);
      const failure = await failureOf(handler(jobContext("research.run", extractPayload()).ctx));
      expect(failure.code, kind).toBe(kind);
      expect(fake.calls).toHaveLength(0);
      // A missing WebP encoder stops cm.extract being offered; listing still is.
      expect(registry.cm.has("cm.extract")).toBe(kind !== "engine_missing");
      expect(registry.cm.has("cm.research.page")).toBe(true);
    }
  });

  it("fails as cm_failed when the intel cannot be mapped onto the contract", async () => {
    const s = researchSetup();
    extractItem(s);
    write(
      join(s.base, "result-extract.json"),
      JSON.stringify({ intel: { intelVersion: 1, depth: "deep" }, item: {}, files: {} }),
    );
    const fake = researchPlatform();
    const { handler } = await researchHandlerFor(s, fake);
    const failure = await failureOf(handler(jobContext("research.run", extractPayload()).ctx));
    expect(failure.code).toBe("cm_failed");
    expect(fake.intel).toHaveLength(0);
  });
});
