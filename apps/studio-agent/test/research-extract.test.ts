import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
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

describe("research.run: delete the media after an extraction", () => {
  const entries = (dir: string) => readdirSync(dir).sort();

  it("leaves exactly meta.json and intel/ after a success", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    const { handler } = await researchHandlerFor(s, researchPlatform());
    const result = await handler(jobContext("research.run", extractPayload()).ctx);
    expect(entries(item)).toEqual(["intel", "meta.json"]);
    expect(entries(join(item, "intel"))).toEqual(["cover.webp", "intel.json", "keyframes.webp"]);
    expect(result.data).toMatchObject({ mediaRemoved: 4 });
  });

  it("cleans the post's folder after a failure, found by the link's id", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    write(
      join(s.base, "result-extract.json"),
      JSON.stringify({ ok: false, error: { kind: "network", message: "reset" } }),
    );
    write(join(s.base, "exit-extract"), "1");
    const { handler } = await researchHandlerFor(s, researchPlatform());
    const failure = await failureOf(handler(jobContext("research.run", extractPayload()).ctx));
    expect(failure.code).toBe("network");
    expect(entries(item)).toEqual(["intel", "meta.json"]);
  });

  it("cleans the post's folder after a cancel", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    const { handler } = await researchHandlerFor(s, researchPlatform());
    const controller = new AbortController();
    controller.abort(new Error("cancelled"));
    const { ctx } = jobContext("research.run", extractPayload(), { signal: controller.signal });
    await expect(handler(ctx)).rejects.toThrow("cancelled");
    expect(entries(item)).toEqual(["intel", "meta.json"]);
  });

  it("fails the job when the item folder is a link out of the library", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    const outside = join(s.base, "outside-item");
    renameSync(item, outside);
    symlinkSync(outside, item);
    const fake = researchPlatform();
    const { handler } = await researchHandlerFor(s, fake);
    const failure = await failureOf(handler(jobContext("research.run", extractPayload()).ctx));
    // Its frames resolve outside the library too: they are not uploaded, and the folder is not
    // cleaned through the link.
    expect(failure.code).toBe("cm_failed");
    expect(fake.calls.filter((call) => call.tool === "research.put_frames")).toHaveLength(0);
    // Nothing outside the library was touched.
    expect(entries(outside)).toContain("video.mp4");
  });

  it("fails as cleanup_failed when only the item folder is a link out of the library", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    // The frames stay inside the library; the folder cm reported is a link out of it.
    const outside = join(s.base, "outside-item");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "video.mp4"), "media");
    const linked = join(s.cmRoot, "library", "tiktok", "blendmaker", "linked");
    symlinkSync(outside, linked);
    const wrapper = JSON.parse(readFileSync(join(s.base, "result-extract.json"), "utf8"));
    wrapper.item.dir = "library/tiktok/blendmaker/linked";
    write(join(s.base, "result-extract.json"), JSON.stringify(wrapper));
    const { handler } = await researchHandlerFor(s, researchPlatform());
    const failure = await failureOf(handler(jobContext("research.run", extractPayload()).ctx));
    expect(failure.code).toBe("cleanup_failed");
    expect(failure.retryable).toBe(false);
    expect(entries(outside)).toEqual(["video.mp4"]);
    expect(entries(item)).toContain("video.mp4");
  });

  it("fails as cleanup_failed, keeping the intel, when media cannot be deleted", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    const fake = researchPlatform();
    const { handler } = await researchHandlerFor(s, fake);
    chmodSync(item, 0o555);
    try {
      const failure = await failureOf(handler(jobContext("research.run", extractPayload()).ctx));
      expect(failure.code).toBe("cleanup_failed");
      expect(failure.retryable).toBe(false);
      expect(failure.message).toMatch(/intel was stored/);
    } finally {
      chmodSync(item, 0o755);
    }
    expect(fake.intel).toHaveLength(1);
    expect(fake.calls.at(-1)?.tool).toBe("research.finalize_frames");
  });

  it("leaves an item another run holds, with a warning", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    writeFileSync(join(item, ".cm.lock"), "123 2026-12-04T12:00:00Z\n");
    const { handler } = await researchHandlerFor(s, researchPlatform());
    const result = await handler(jobContext("research.run", extractPayload()).ctx);
    expect(entries(item)).toContain("video.mp4");
    expect(result.warnings.map((warning) => warning.code)).toContain("cleanup_skipped");
  });

  it("cleans an item whose lock is stale", async () => {
    const s = researchSetup();
    const item = extractItem(s);
    const lock = join(item, ".cm.lock");
    writeFileSync(lock, "123 2026-12-01T12:00:00Z\n");
    const old = new Date(Date.now() - 3 * 60 * 60_000);
    utimesSync(lock, old, old);
    const { handler } = await researchHandlerFor(s, researchPlatform());
    await handler(jobContext("research.run", extractPayload()).ctx);
    expect(entries(item)).toEqual([".cm.lock", "intel", "meta.json"]);
  });
});
