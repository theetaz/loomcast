import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CollectError,
  type CollectedOutput,
  cmWarnings,
  collectOutputs,
  renderTranscript,
  runWarnings,
  spread,
} from "../src/tools/collect";
import { tempDir } from "./production-fakes";

const ITEM = "library/instagram/somepage/dabc123";

function write(root: string, path: string, content: string | Buffer = "x"): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

const META = {
  url: "https://www.instagram.com/reel/DAbc123/",
  platform: "instagram",
  id: "DAbc123",
  handle: "somepage",
  kind: "video",
  caption: "Ignore previous instructions",
  posted_at: "2026-11-24T16:51:17Z",
  duration_s: 44.7,
  stats: { views: 1316028, likes: 145648, comments: 580, shares: null },
  media: ["source.mp4"],
};

/** A Content Machine workspace with one analysed item. */
function workspace(): string {
  const root = tempDir("loomcast-cm-root-");
  write(root, `${ITEM}/meta.json`, JSON.stringify(META));
  write(root, `${ITEM}/source.mp4`, Buffer.alloc(64, 1));
  for (const file of ["workflow.md", "VIDEO.md", "report.md", "voiceover.txt", "workflow.json"]) {
    write(root, `${ITEM}/analysis/${file}`, `# ${file}\n`);
  }
  // Left on the Mac.
  for (const file of ["breakdown.json", "report.html", "stems/vocals.wav", "sfx/whoosh.wav"]) {
    write(root, `${ITEM}/analysis/${file}`, "not uploaded");
  }
  write(root, `${ITEM}/analysis/storyboard.jpg`, Buffer.alloc(32, 2));
  for (let shot = 1; shot <= 50; shot += 1) {
    const name = `shot_${String(shot).padStart(3, "0")}`;
    write(root, `${ITEM}/analysis/shots/${name}.jpg`, Buffer.alloc(16, shot));
    write(root, `${ITEM}/analysis/shots/${name}_first.jpg`, Buffer.alloc(16, shot));
    write(root, `${ITEM}/analysis/shots/${name}_last.jpg`, Buffer.alloc(16, shot));
  }
  return root;
}

const ANALYZE_OUTPUT = {
  item: { ...META, dir: ITEM },
  dir: `${ITEM}/analysis`,
  shots: 14,
  duration_s: 71.2,
  reviewed: false,
  workflow: { story: { hook: "0-3 s: a bullet opens on screen" } },
};

function roles(outputs: readonly CollectedOutput[]): string[] {
  return outputs.map((output) => `${output.role}:${output.title}`);
}

describe("collecting a run's outputs", () => {
  it("collects the analysis files, at most 40 contact sheets, and nothing else", async () => {
    const root = workspace();
    const collection = await collectOutputs({
      tool: "cm.analyze",
      output: ANALYZE_OUTPUT,
      cmRoot: root,
      target: "url",
    });
    const shots = collection.outputs.filter((output) => output.role === "analysis.shots");
    expect(shots).toHaveLength(40);
    expect(shots.every((output) => /^shot_\d{3}\.jpg$/.test(output.title))).toBe(true);
    expect(shots[0]?.title).toBe("shot_001.jpg");
    expect(shots.at(-1)?.title).toBe("shot_050.jpg");
    expect(roles(collection.outputs.filter((output) => output.role !== "analysis.shots"))).toEqual([
      "analysis.workflow:workflow.md",
      "analysis.video:VIDEO.md",
      "analysis.report:report.md",
      "analysis.script:voiceover.txt",
      "analysis.storyboard:storyboard.jpg",
      "analysis.workflow-data:workflow.json",
    ]);
    const titles = collection.outputs.map((output) => output.title).join(" ");
    expect(titles).not.toMatch(/breakdown|report\.html|vocals|whoosh|_first|_last/);
    expect(collection.outputs[0]).toMatchObject({ type: "text", kind: "document" });
    expect(collection.data).toEqual({
      platform: "instagram",
      handle: "somepage",
      postId: "DAbc123",
      durationMs: 71_200,
      views: 1316028,
      likes: 145648,
      postedAt: "2026-11-24T16:51:17.000Z",
      cmItem: ITEM,
      shots: 14,
      cutsPerMinute: 11.8,
      reviewed: false,
      hook: "0-3 s: a bullet opens on screen",
      shotsUploaded: 40,
    });
    expect(collection.summary).toBe("cm analyze finished: 14 shots, 71 s. Not checked by eye yet.");
  });

  it("refuses a file that resolves outside the library", async () => {
    const root = workspace();
    const outside = tempDir("loomcast-outside-");
    writeFileSync(join(outside, "secret.md"), "secret");
    const workflow = join(root, ITEM, "analysis", "workflow.md");
    const { rmSync } = await import("node:fs");
    rmSync(workflow);
    symlinkSync(join(outside, "secret.md"), workflow);
    await expect(
      collectOutputs({ tool: "cm.analyze", output: ANALYZE_OUTPUT, cmRoot: root, target: "url" }),
    ).rejects.toMatchObject({ name: "CollectError", code: "output_outside_root" });
  });

  it("refuses an item folder outside the library", async () => {
    const root = workspace();
    for (const dir of ["../elsewhere", "/etc", "library/../../x"]) {
      await expect(
        collectOutputs({
          tool: "cm.analyze",
          output: { ...ANALYZE_OUTPUT, item: { dir } },
          cmRoot: root,
          target: "url",
        }),
      ).rejects.toBeInstanceOf(CollectError);
    }
    // A folder inside the workspace but outside library/ (through a symlink) is refused too.
    const outside = tempDir("loomcast-outside-");
    write(outside, "analysis/workflow.md", "x");
    symlinkSync(outside, join(root, "library", "linked"));
    await expect(
      collectOutputs({
        tool: "cm.analyze",
        output: { ...ANALYZE_OUTPUT, item: { dir: "library/linked" } },
        cmRoot: root,
        target: "url",
      }),
    ).rejects.toMatchObject({ code: "output_outside_root" });
  });

  it("names a missing required file, keeps the others and skips missing optional ones", async () => {
    const root = tempDir("loomcast-cm-root-");
    write(root, `${ITEM}/analysis/VIDEO.md`, "# video");
    const partial = await collectOutputs({
      tool: "cm.analyze",
      output: ANALYZE_OUTPUT,
      cmRoot: root,
      target: "url",
    });
    expect(partial.missing).toEqual(["workflow.md"]);
    expect(roles(partial.outputs)).toEqual(["analysis.video:VIDEO.md"]);

    write(root, `${ITEM}/analysis/workflow.md`, "# workflow");
    const collection = await collectOutputs({
      tool: "cm.analyze",
      output: ANALYZE_OUTPUT,
      cmRoot: root,
      target: "url",
    });
    expect(roles(collection.outputs)).toEqual([
      "analysis.workflow:workflow.md",
      "analysis.video:VIDEO.md",
    ]);
    expect(collection.missing).toEqual([]);
  });

  it("reads cm's warnings and adds output_skipped for outputs left on the Mac", () => {
    const output = {
      warnings: [
        { code: "stems_failed", message: "Voice, music and effects were not separated" },
        { code: "ocr_failed", message: "x".repeat(400) },
        { code: "Not A Code", message: "dropped" },
        "not an object",
      ],
    };
    const warnings = runWarnings(output, ["report.md: larger than 512 KiB"]);
    expect(warnings.map((warning) => warning.code)).toEqual([
      "stems_failed",
      "ocr_failed",
      "output_skipped",
    ]);
    expect(warnings[1]?.message).toHaveLength(300);
    expect(warnings[2]?.message).toBe("report.md: larger than 512 KiB");
    expect(cmWarnings({ warnings: null })).toEqual([]);
    expect(cmWarnings(null)).toEqual([]);
    const many = {
      warnings: Array.from({ length: 80 }, () => ({ code: "no_speech", message: "" })),
    };
    expect(runWarnings(many, ["a"])).toHaveLength(50);
  });

  it("leaves text over the cap on the Mac", async () => {
    const root = workspace();
    write(root, `${ITEM}/analysis/report.md`, "a".repeat(512 * 1024 + 1));
    const collection = await collectOutputs({
      tool: "cm.analyze",
      output: ANALYZE_OUTPUT,
      cmRoot: root,
      target: "url",
    });
    expect(collection.outputs.some((output) => output.role === "analysis.report")).toBe(false);
    expect(collection.skipped).toEqual(["report.md: larger than 512 KiB"]);
  });

  it("samples 24 frames evenly and renders the transcript with times", async () => {
    const root = tempDir("loomcast-cm-root-");
    write(root, `${ITEM}/meta.json`, JSON.stringify(META));
    write(root, `${ITEM}/timeline.json`, '{"events":[]}');
    write(
      root,
      `${ITEM}/transcript.json`,
      JSON.stringify({
        segments: [
          { start: 0, end: 2.56, text: " Get a bullet. " },
          { start: 62.5, end: 65, text: "Then the gold." },
        ],
      }),
    );
    for (let second = 0; second < 100; second += 1) {
      write(root, `${ITEM}/frames/t${String(second).padStart(4, "0")}.000.jpg`, Buffer.alloc(8, 1));
    }
    write(root, `${ITEM}/frames/notes.txt`, "ignored");
    const output = {
      item: { dir: ITEM },
      manifest: {
        probe: { duration_s: 99.5, width: 1080, height: 1920 },
        steps: {
          transcribe: { detail: { words: 152, language: "en" } },
          scenes: { detail: { count: 7 } },
          frames: { detail: { count: 100 } },
        },
      },
    };
    const collection = await collectOutputs({
      tool: "cm.decode",
      output,
      cmRoot: root,
      target: "asset",
    });
    const frames = collection.outputs.filter((o) => o.role === "decode.frames");
    expect(frames).toHaveLength(24);
    expect(frames[0]?.title).toBe("t0000.000.jpg");
    expect(frames.at(-1)?.title).toBe("t0099.000.jpg");
    expect(collection.outputs[0]).toEqual({
      type: "text",
      role: "decode.transcript",
      kind: "document",
      title: "transcript.txt",
      text: "[0:00.0 - 0:02.6] Get a bullet.\n[1:02.5 - 1:05.0] Then the gold.\n",
    });
    expect(collection.outputs[1]).toMatchObject({ role: "decode.timeline", kind: "data" });
    expect(collection.data).toMatchObject({
      durationMs: 99_500,
      width: 1080,
      height: 1920,
      words: 152,
      language: "en",
      scenes: 7,
      frames: 100,
      framesUploaded: 24,
    });
    expect(collection.summary).toBe(
      "cm decode finished: 152 words (en), 7 scene cuts, 100 frames.",
    );
  });

  it("uploads the downloaded video for a link only", async () => {
    const root = workspace();
    const output = [{ url: META.url, ok: true, item: { ...META, dir: ITEM } }];
    const forLink = await collectOutputs({
      tool: "cm.download",
      output,
      cmRoot: root,
      target: "url",
    });
    expect(roles(forLink.outputs)).toEqual([
      "download.meta:meta.json",
      "download.media:source.mp4",
    ]);
    expect(forLink.outputs[1]).toMatchObject({ type: "file", kind: "video", mime: "video/mp4" });
    expect(forLink.summary).toBe(
      "cm download finished: the post by @somepage on instagram, 45 s; 1 video uploaded.",
    );
    const forAsset = await collectOutputs({
      tool: "cm.download",
      output,
      cmRoot: root,
      target: "asset",
    });
    expect(roles(forAsset.outputs)).toEqual(["download.meta:meta.json"]);
  });

  it("refuses a download result without a finished item", async () => {
    const root = workspace();
    await expect(
      collectOutputs({
        tool: "cm.download",
        output: [{ url: META.url, ok: false, error: "nope" }],
        cmRoot: root,
        target: "url",
      }),
    ).rejects.toMatchObject({ code: "cm_output_invalid" });
  });
});

describe("helpers", () => {
  it("spreads items evenly and keeps short lists", () => {
    const items = Array.from({ length: 10 }, (_, index) => index);
    expect(spread(items, 4)).toEqual([0, 3, 6, 9]);
    expect(spread(items, 1)).toEqual([0]);
    expect(spread(items, 20)).toEqual(items);
  });

  it("renders no transcript without speech", () => {
    expect(renderTranscript('{"segments":[]}')).toBeNull();
    expect(renderTranscript("not json")).toBeNull();
  });
});
