import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { PostIntelSchema, type ToolRunPayload } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { JobFailure } from "../src/handlers";
import { createHandlers, type OptionalHandler } from "../src/jobs/index";
import { installToolRun, probeCm } from "../src/jobs/tool-run";
import { createLogger, silentLogger } from "../src/logger";
import { ids, tempAgentPaths, testConfig } from "./helpers";
import {
  contentItem,
  contentVersion,
  FakePlatform,
  fakeStore,
  jobContext,
  tempDir,
} from "./production-fakes";

// The whole `tool.run` job against a fake `cm` (a shell script that prints canned results and
// records its arguments) and a fake platform that keeps artifacts in memory.

const PROJECT = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const RUN = "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
const ASSET = "9c3d4e5f-6a7b-4c8d-ae9f-1a2b3c4d5e6f";
const URL_ = "https://www.instagram.com/reel/DAbc123/";
const ITEM = "library/instagram/somepage/dabc123";
const BASE_ENV = { PATH: "/usr/bin:/bin", HOME: "/tmp", LANG: "en_US.UTF-8" };

const FAKE_CM = `#!/bin/sh
case "$1" in
  --version) echo "cm version 1.4.0" ;;
  doctor)
    if [ -f "$CM_ROOT/../doctor-broken" ]; then
      printf '[{"name":"workspace","ok":false,"detail":"cm.yaml not found"}]\\n'
    elif [ -f "$CM_ROOT/../engine-missing" ]; then
      printf '[{"name":"workspace","ok":true,"detail":"%s"},{"name":"breakdown engine","ok":false,"detail":"not set up"}]\\n' "$CM_ROOT"
    else
      printf '[{"name":"ffmpeg","ok":false,"detail":"not on PATH"},{"name":"workspace","ok":true,"detail":"%s"}]\\n' "$CM_ROOT"
    fi
    exit 1 ;;
  tools)
    if [ -f "$CM_ROOT/../catalog.json" ]; then cat "$CM_ROOT/../catalog.json"; else echo "cm: unknown command "tools"" >&2; exit 2; fi ;;
  *)
    for a in "$@"; do printf '%s\\n' "$a"; done > "$CM_ROOT/../argv-$1.txt"
    echo '{"phase":"shots","done":1,"total":4,"message":"shots (1/4)"}' >&2
    echo 'engine: loading models' >&2
    cat "$CM_ROOT/../result-$1.json"
    if [ -f "$CM_ROOT/../exit-$1" ]; then exit "$(cat "$CM_ROOT/../exit-$1")"; fi ;;
esac
`;

function write(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

interface Setup {
  readonly base: string;
  readonly cmRoot: string;
  readonly cmPath: string;
  readonly workspaceRoot: string;
}

/** A fake `cm`, its workspace with one analysed item, and canned results. */
function setup(): Setup {
  const base = realpathSync(tempDir("loomcast-tool-run-"));
  const cmRoot = join(base, "content-machine");
  const cmPath = join(base, "bin", "cm");
  write(cmPath, FAKE_CM);
  chmodSync(cmPath, 0o755);
  const item = join(cmRoot, ITEM);
  write(
    join(item, "meta.json"),
    JSON.stringify({ platform: "instagram", id: "DAbc123", handle: "somepage", media: [] }),
  );
  write(join(item, "analysis", "workflow.md"), "# Workflow\n");
  write(join(item, "analysis", "VIDEO.md"), "# Video\n");
  write(join(item, "analysis", "storyboard.jpg"), Buffer.alloc(64, 7));
  write(join(item, "analysis", "shots", "shot_001.jpg"), Buffer.alloc(32, 1));
  write(join(item, "analysis", "shots", "shot_002.jpg"), Buffer.alloc(32, 2));
  write(
    join(base, "result-analyze.json"),
    JSON.stringify({ item: { dir: ITEM }, shots: 2, duration_s: 21, reviewed: true }),
  );
  return { base, cmRoot, cmPath, workspaceRoot: join(base, "Loomcast") };
}

/** The registered `tool.run` handler around a fake platform and object store. */
async function handlerFor(s: Setup, fake: FakePlatform, failures: number[] = []) {
  const { fetch, requests } = fakeStore(fake, failures);
  const registry = await createHandlers(
    {
      config: testConfig({ cmPath: s.cmPath, cmRoot: s.cmRoot, workspaceRoot: s.workspaceRoot }),
      paths: tempAgentPaths(),
      log: silentLogger,
    },
    [toolRunEntry(fake, fetch)],
  );
  const handler = registry.get("tool.run");
  if (handler === undefined) throw new Error("tool.run was not registered");
  return { handler, requests };
}

/** The arguments the fake `cm` was last called with for `command`. */
function argvOf(s: Setup, command: string): string[] {
  return readFileSync(join(s.base, `argv-${command}.txt`), "utf8")
    .split("\n")
    .filter(Boolean);
}

function payload(overrides: Partial<ToolRunPayload> = {}): ToolRunPayload {
  return {
    workspaceId: ids.workspace,
    studioProjectId: PROJECT,
    runId: RUN,
    tool: "cm.analyze",
    args: { noStems: true },
    target: { kind: "url", url: URL_ },
    ...overrides,
  };
}

function platform(): FakePlatform {
  return new FakePlatform({ item: contentItem(), version: contentVersion() } as never);
}

describe("tool.run", () => {
  it("runs cm on a link, reports progress and uploads the outputs", async () => {
    const s = setup();
    const fake = platform();
    const { handler } = await handlerFor(s, fake);
    const { ctx, events } = jobContext("tool.run", payload());
    const result = await handler(ctx);

    expect(argvOf(s, "analyze")).toEqual([
      "analyze",
      "--no-stems",
      "--json",
      "--progress",
      "ndjson",
      "--",
      URL_,
    ]);
    expect(events).toContainEqual({
      kind: "status",
      data: { state: "shots", progress: 0.25, message: "shots (1/4)" },
    });
    expect(events).toContainEqual({
      kind: "log",
      data: { level: "debug", message: "engine: loading models" },
    });
    expect(result.summary).toBe("cm analyze finished: 2 shots, 21 s.");
    expect(result.cmVersion).toBe("1.4.0");
    expect(result.data).toMatchObject({
      cmItem: ITEM,
      shots: 2,
      reviewed: true,
      postId: "DAbc123",
    });
    expect(result.artifactIds).toHaveLength(5);
    const added = fake.toolCalls("studio.add_artifact") as {
      runId: string;
      role: string;
      title: string;
      text?: string;
      upload?: unknown;
    }[];
    expect(added.map((call) => `${call.role}:${call.title}`)).toEqual([
      "analysis.workflow:workflow.md",
      "analysis.video:VIDEO.md",
      "analysis.storyboard:storyboard.jpg",
      "analysis.shots:shot_001.jpg",
      "analysis.shots:shot_002.jpg",
    ]);
    expect(added.every((call) => call.runId === RUN)).toBe(true);
    expect(added[0]?.text).toBe("# Workflow\n");
    expect(fake.toolCalls("studio.finalize_artifact")).toHaveLength(3);
  });

  it("analyses with --intel and uploads the intel and keyframes where cm has them", async () => {
    const s = setup();
    writeCatalog(s, [
      { id: "cm.extract", status: "done" },
      { id: "cm.signature", status: "done" },
    ]);
    const item = join(s.cmRoot, ITEM);
    write(
      join(item, "meta.json"),
      JSON.stringify({
        url: URL_,
        platform: "instagram",
        id: "DAbc123",
        handle: "somepage",
        media: [],
      }),
    );
    write(
      join(item, "analysis", "intel.json"),
      readFileSync(join(import.meta.dirname, "fixtures", "intel.v1.json")),
    );
    write(join(item, "analysis", "keyframes.webp"), Buffer.alloc(96, 9));
    const fake = platform();
    const { handler } = await handlerFor(s, fake);
    const result = await handler(jobContext("tool.run", payload()).ctx);

    expect(argvOf(s, "analyze")).toEqual([
      "analyze",
      "--no-stems",
      "--intel",
      "--json",
      "--progress",
      "ndjson",
      "--",
      URL_,
    ]);
    const added = fake.toolCalls("studio.add_artifact") as {
      role: string;
      kind: string;
      text?: string;
    }[];
    expect(added.map((call) => call.role)).toEqual([
      "analysis.workflow",
      "analysis.video",
      "analysis.storyboard",
      "analysis.shots",
      "analysis.shots",
      "analysis.intel",
      "analysis.keyframes",
    ]);
    const intel = added.find((call) => call.role === "analysis.intel");
    expect(intel?.kind).toBe("data");
    const parsed = PostIntelSchema.safeParse(JSON.parse(intel?.text ?? "null"));
    expect(parsed.success).toBe(true);
    expect(parsed.data?.source).toEqual({
      platform: "instagram",
      url: URL_,
      externalId: "DAbc123",
      handle: "somepage",
    });
    expect(result.artifactIds).toHaveLength(7);
  });

  it("succeeds without intel or keyframes when cm wrote none", async () => {
    const s = setup();
    writeCatalog(s, [
      { id: "cm.extract", status: "done" },
      { id: "cm.signature", status: "done" },
    ]);
    const fake = platform();
    const { handler } = await handlerFor(s, fake);
    const result = await handler(jobContext("tool.run", payload()).ctx);
    expect(result.artifactIds).toHaveLength(5);
    expect(result.data.warnings).toBeUndefined();
  });

  it("leaves out an intel it cannot map, with a warning", async () => {
    const s = setup();
    write(join(s.cmRoot, ITEM, "analysis", "intel.json"), JSON.stringify({ intelVersion: 9 }));
    const fake = platform();
    const { handler } = await handlerFor(s, fake);
    const result = await handler(jobContext("tool.run", payload()).ctx);
    const roles = (fake.toolCalls("studio.add_artifact") as { role: string }[]).map((c) => c.role);
    expect(roles).not.toContain("analysis.intel");
    expect(result.data.warnings).toEqual([
      { code: "output_skipped", message: expect.stringMatching(/^intel\.json: /) },
    ]);
  });

  it("succeeds with cm's warnings in the run's data", async () => {
    const s = setup();
    write(
      join(s.base, "result-analyze.json"),
      JSON.stringify({
        item: { dir: ITEM },
        shots: 2,
        duration_s: 21,
        reviewed: false,
        warnings: [
          { code: "stems_failed", message: "Voice, music and effects were not separated" },
          { code: "no_speech", message: "No reliable speech" },
        ],
      }),
    );
    const { handler } = await handlerFor(s, platform());
    const result = await handler(jobContext("tool.run", payload()).ctx);
    expect(result.data.warnings).toEqual([
      { code: "stems_failed", message: "Voice, music and effects were not separated" },
      { code: "no_speech", message: "No reliable speech" },
    ]);
  });

  it("has no warnings in the data when cm reports none", async () => {
    const s = setup();
    write(
      join(s.base, "result-analyze.json"),
      JSON.stringify({ item: { dir: ITEM }, shots: 2, duration_s: 21, warnings: [] }),
    );
    const { handler } = await handlerFor(s, platform());
    const result = await handler(jobContext("tool.run", payload()).ctx);
    expect(result.data).not.toHaveProperty("warnings");
  });

  it("uploads what it has, then fails as output_missing without a required output", async () => {
    const s = setup();
    rmSync(join(s.cmRoot, ITEM, "analysis", "workflow.md"));
    const fake = platform();
    const { handler } = await handlerFor(s, fake);
    await expect(handler(jobContext("tool.run", payload()).ctx)).rejects.toMatchObject({
      code: "output_missing",
      message: "cm did not write workflow.md. 4 outputs were saved before it failed.",
      retryable: false,
    });
    const added = fake.toolCalls("studio.add_artifact") as { role: string; runId: string }[];
    expect(added.map((call) => call.role)).toEqual([
      "analysis.video",
      "analysis.storyboard",
      "analysis.shots",
      "analysis.shots",
    ]);
    expect(added.every((call) => call.runId === RUN)).toBe(true);
  });

  it("uploads nothing twice on a second attempt", async () => {
    const s = setup();
    const fake = platform();
    const { handler, requests } = await handlerFor(s, fake);
    const first = await handler(jobContext("tool.run", payload()).ctx);
    const puts = requests.filter((request) => request.method === "PUT").length;
    expect(puts).toBe(3);
    const second = await handler(jobContext("tool.run", payload()).ctx);
    expect(second.artifactIds).toEqual(first.artifactIds);
    expect(requests.filter((request) => request.method === "PUT")).toHaveLength(puts);
    expect(fake.artifacts.size).toBe(5);
  });

  it("downloads an uploaded source and runs cm on the file", async () => {
    const s = setup();
    const fake = platform();
    const bytes = Buffer.from("fake video bytes");
    fake.addReadyAsset(ASSET, "reference_media", bytes, { itemId: null, mime: "video/mp4" });
    write(join(s.cmRoot, "library/local/files/clip/meta.json"), "{}");
    write(join(s.cmRoot, "library/local/files/clip/timeline.json"), '{"events":[]}');
    write(
      join(s.base, "result-decode.json"),
      JSON.stringify({ item: { dir: "library/local/files/clip" }, manifest: { steps: {} } }),
    );
    const { handler } = await handlerFor(s, fake);
    const target = { kind: "asset", assetId: ASSET, filename: "clip.mp4" } as const;
    const decode = payload({ tool: "cm.decode", args: { maxFrames: 12 }, target });
    const result = await handler(jobContext("tool.run", decode).ctx);
    const path = join(
      s.workspaceRoot,
      "projects",
      ids.workspace,
      "studio",
      PROJECT,
      "sources",
      ASSET,
      "clip.mp4",
    );
    expect(readFileSync(path)).toEqual(bytes);
    expect(argvOf(s, "decode")).toEqual([
      "decode",
      "--max-frames=12",
      "--json",
      "--progress",
      "ndjson",
      "--",
      path,
    ]);
    expect(result.summary).toBe("cm decode finished.");
    expect(fake.toolCalls("asset.get_url")).toEqual([{ assetId: ASSET }]);

    // A second attempt finds the file already there and does not download it again.
    await handler(jobContext("tool.run", decode).ctx);
    expect(fake.toolCalls("asset.get_url")).toHaveLength(2);
  });

  it("refuses a source that is not reference media of the workspace", async () => {
    const s = setup();
    const fake = platform();
    fake.addReadyAsset(ASSET, "render", Buffer.from("x"));
    const { handler } = await handlerFor(s, fake);
    const target = { kind: "asset", assetId: ASSET, filename: "clip.mp4" } as const;
    const failure = await handler(jobContext("tool.run", payload({ target })).ctx).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(JobFailure);
    expect((failure as JobFailure).code).toBe("invalid_payload");
    expect(existsSync(join(s.base, "argv-analyze.txt"))).toBe(false);
  });

  it("fails as upload_failed, retryable, when the outputs cannot be uploaded", async () => {
    const s = setup();
    const { handler } = await handlerFor(s, platform(), [403]);
    const failure = (await handler(jobContext("tool.run", payload()).ctx).catch(
      (error: unknown) => error,
    )) as JobFailure;
    expect(failure.code).toBe("upload_failed");
    expect(failure.retryable).toBe(true);
  });

  it("fails with cm's error kind and stops offering cm.analyze when its engine is missing", async () => {
    const s = setup();
    writeFileSync(
      join(s.base, "result-analyze.json"),
      JSON.stringify({
        ok: false,
        error: { kind: "engine_missing", message: "run cm analyze setup" },
      }),
    );
    writeFileSync(join(s.base, "exit-analyze"), "1");
    const fake = platform();
    const { fetch } = fakeStore(fake);
    const registry = await createHandlers(
      {
        config: testConfig({ cmPath: s.cmPath, cmRoot: s.cmRoot, workspaceRoot: s.workspaceRoot }),
        paths: tempAgentPaths(),
        log: silentLogger,
      },
      [toolRunEntry(fake, fetch)],
    );
    const handler = registry.get("tool.run");
    if (handler === undefined) throw new Error("tool.run was not registered");
    await expect(handler(jobContext("tool.run", payload()).ctx)).rejects.toMatchObject({
      code: "engine_missing",
      message: "run cm analyze setup",
      retryable: false,
    });
    expect(registry.cm.tools()).toEqual(["cm.download", "cm.decode"]);
    // The next analysis fails at once, without running cm.
    await expect(handler(jobContext("tool.run", payload()).ctx)).rejects.toMatchObject({
      code: "engine_missing",
    });
    expect(fake.toolCalls("studio.add_artifact")).toEqual([]);
  });

  it("maps item_busy from cm without retrying the job itself", async () => {
    const s = setup();
    writeFileSync(
      join(s.base, "result-analyze.json"),
      JSON.stringify({
        ok: false,
        error: { kind: "item_busy", message: "another run holds the item", retryAfterS: 120 },
      }),
    );
    writeFileSync(join(s.base, "exit-analyze"), "1");
    const { handler } = await handlerFor(s, platform());
    const failure = await handler(jobContext("tool.run", payload()).ctx).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(JobFailure);
    expect((failure as JobFailure).toJobError()).toEqual({
      code: "item_busy",
      message: "another run holds the item",
      retryable: false,
      retryAfterS: 120,
    });
  });

  it("refuses a payload whose arguments do not fit the tool", async () => {
    const s = setup();
    const { handler } = await handlerFor(s, platform());
    const { ctx } = jobContext("tool.run", payload({ args: { deep: true } }));
    await expect(handler(ctx)).rejects.toMatchObject({ code: "invalid_payload" });
  });

  it("is not advertised when cm doctor finds no workspace", async () => {
    const s = setup();
    writeFileSync(join(s.base, "doctor-broken"), "");
    const lines: string[] = [];
    const registry = await createHandlers(
      {
        config: testConfig({ cmPath: s.cmPath, cmRoot: s.cmRoot, workspaceRoot: s.workspaceRoot }),
        paths: tempAgentPaths(),
        log: createLogger({ write: (line) => lines.push(line) }),
      },
      [toolRunEntry(platform())],
    );
    expect(registry.has("tool.run")).toBe(false);
    expect(registry.types()).toEqual(["system.ping"]);
    expect(lines.filter((line) => line.includes("not advertising"))).toHaveLength(1);
    expect(lines.join("")).toContain("cm.yaml not found");
  });

  it("is not advertised when cm is missing", async () => {
    const s = setup();
    await expect(probeCm({ cmPath: join(s.base, "missing-cm"), env: BASE_ENV })).rejects.toThrow(
      /not installed/,
    );
  });

  it("reads the workspace from cm doctor when cmRoot is not set", async () => {
    const s = setup();
    const probe = await probeCm({ cmPath: s.cmPath, env: { ...BASE_ENV, CM_ROOT: s.cmRoot } });
    expect(probe).toEqual({
      cmPath: s.cmPath,
      cmRoot: s.cmRoot,
      setCmRoot: false,
      cmVersion: "1.4.0",
      analyzeReady: true,
      commands: [],
    });
  });

  it("lists the built catalogue commands of cm tools ls", async () => {
    const s = setup();
    writeCatalog(s, [
      { id: "cm.signature", status: "done" },
      { id: "cm.extract", status: "done" },
      { id: "cm.research.discover", status: "planned" },
      { id: "Not An Id", status: "done" },
    ]);
    const probe = await probeCm({ cmPath: s.cmPath, cmRoot: s.cmRoot, env: BASE_ENV });
    expect(probe.commands).toEqual(["cm.extract", "cm.signature"]);
  });

  it("offers the research tools only when cm lists cm.extract and cm.signature as built", async () => {
    const cases: [{ id: string; status: string }[] | null, string[]][] = [
      [null, []],
      [[{ id: "cm.extract", status: "done" }], []],
      [
        [
          { id: "cm.extract", status: "done" },
          { id: "cm.signature", status: "planned" },
        ],
        [],
      ],
      [
        [
          { id: "cm.extract", status: "done" },
          { id: "cm.signature", status: "done" },
        ],
        ["cm.research.page", "cm.extract"],
      ],
    ];
    for (const [catalog, research] of cases) {
      const s = setup();
      if (catalog !== null) writeCatalog(s, catalog);
      const registry = await createHandlers(
        {
          config: testConfig({
            cmPath: s.cmPath,
            cmRoot: s.cmRoot,
            workspaceRoot: s.workspaceRoot,
          }),
          paths: tempAgentPaths(),
          log: silentLogger,
        },
        [toolRunEntry(platform())],
      );
      expect(registry.cm.researchTools()).toEqual(research);
      expect(registry.cm.tools()).toEqual(["cm.download", "cm.decode", "cm.analyze", ...research]);
    }
  });

  it("records cm and its tools on the registry for hello", async () => {
    const s = setup();
    const registry = await createHandlers(
      {
        config: testConfig({ cmPath: s.cmPath, cmRoot: s.cmRoot, workspaceRoot: s.workspaceRoot }),
        paths: tempAgentPaths(),
        log: silentLogger,
      },
      [toolRunEntry(platform())],
    );
    expect(registry.cm.probe()?.cmVersion).toBe("1.4.0");
    expect(registry.cm.tools()).toEqual(["cm.download", "cm.decode", "cm.analyze"]);
  });

  it("leaves cm.analyze out when cm doctor finds no breakdown engine", async () => {
    const s = setup();
    writeFileSync(join(s.base, "engine-missing"), "");
    const registry = await createHandlers(
      {
        config: testConfig({ cmPath: s.cmPath, cmRoot: s.cmRoot, workspaceRoot: s.workspaceRoot }),
        paths: tempAgentPaths(),
        log: silentLogger,
      },
      [toolRunEntry(platform())],
    );
    expect(registry.has("tool.run")).toBe(true);
    expect(registry.cm.probe()?.analyzeReady).toBe(false);
    expect(registry.cm.tools()).toEqual(["cm.download", "cm.decode"]);
  });

  it("reports no cm when cm doctor fails", async () => {
    const s = setup();
    writeFileSync(join(s.base, "doctor-broken"), "");
    const registry = await createHandlers(
      {
        config: testConfig({ cmPath: s.cmPath, cmRoot: s.cmRoot, workspaceRoot: s.workspaceRoot }),
        paths: tempAgentPaths(),
        log: silentLogger,
      },
      [toolRunEntry(platform())],
    );
    expect(registry.cm.probe()).toBeNull();
    expect(registry.cm.tools()).toEqual([]);
  });
});

/** The catalogue the fake `cm tools ls --json` prints. */
function writeCatalog(s: Setup, tools: { id: string; status: string }[]): void {
  write(join(s.base, "catalog.json"), JSON.stringify({ source: "content-machine", tools }));
}

function toolRunEntry(
  fake: FakePlatform,
  fetch?: ReturnType<typeof fakeStore>["fetch"],
): OptionalHandler {
  return {
    type: "tool.run",
    install: (registry, deps) =>
      installToolRun(registry, deps, {
        connect: async () => fake,
        env: BASE_ENV,
        ...(fetch === undefined ? {} : { fetch }),
      }),
  };
}
