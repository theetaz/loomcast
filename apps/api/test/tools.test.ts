import { randomUUID } from "node:crypto";
import {
  type ProgressReportInput,
  ProgressReportSchema,
  type ToolCatalogInput,
  ToolCatalogResponseSchema,
  toolArgsJsonSchema,
} from "@loomcast/contracts";
import { auditLog, toolCatalogs } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpError } from "../src/lib/errors";
import { progressServiceFor } from "../src/modules/progress";
import {
  matchToolName,
  type ToolCatalogActor,
  type ToolCatalogService,
  toolCatalogChecksum,
  toolCatalogServiceFor,
} from "../src/modules/tools";
import {
  call,
  createPipelineHarness,
  eventsOf,
  insertItem,
  insertWorkspace,
  type PipelineHarness,
} from "./pipeline-support";
import { errorCode } from "./support";

let h: PipelineHarness;
let service: ToolCatalogService;
let actor: ToolCatalogActor;
let workspaceId: string;

beforeAll(async () => {
  h = await createPipelineHarness();
  service = toolCatalogServiceFor(h.deps);
  actor = { kind: "user", id: h.userId, userId: h.userId };
  workspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h?.close();
});

function tool(id: string, group = "download") {
  return {
    id,
    usage: id.replaceAll(".", " "),
    aliases: [],
    group,
    status: "done" as const,
    summary: `Runs ${id}.`,
    descriptionMd: null,
    flags: [],
    subcommands: [],
    outputs: [],
    needs: [],
    docs: null,
  };
}

function catalogOf(version: string, extra: ReturnType<typeof tool>[] = []): ToolCatalogInput {
  return {
    source: "content-machine",
    version,
    groups: [
      { id: "download", title: "Download & decode", description: "Fetch <posts> & decode." },
      { id: "audio", title: "Audio", description: "Voices." },
    ],
    tools: [
      tool("cm.download"),
      tool("cm.decode"),
      tool("cm.say", "audio"),
      tool("cm.reel.check", "audio"),
      ...extra,
    ],
    dependencies: [
      {
        id: "ffmpeg",
        name: "ffmpeg / ffprobe",
        kind: "binary",
        summary: "Cuts video.",
        usedBy: ["cm.decode"],
        url: "https://ffmpeg.org",
      },
    ],
  };
}

async function rejection(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
}

describe("tool catalogue", () => {
  it("answers null before the first publish", async () => {
    const response = await call(h, "GET", "/api/tools");
    expect(response.status).toBe(200);
    expect(ToolCatalogResponseSchema.parse(await response.json())).toEqual({ catalog: null });
    expect(await service.state()).toEqual({
      source: "content-machine",
      version: null,
      checksum: null,
      publishedAt: null,
    });
  });

  it("publishes, then changes nothing for the same checksum, then replaces it", async () => {
    const first = catalogOf("0.19.0");
    const checksum = toolCatalogChecksum(first as never);
    const published = await service.publish(first, checksum, actor);
    expect(published).toMatchObject({
      source: "content-machine",
      version: "0.19.0",
      checksum,
      changed: true,
    });
    expect(eventsOf(h.live, "tools.catalog.published").at(-1)?.payload).toEqual({
      version: "0.19.0",
    });
    const audits = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "tool_catalog.published"));
    expect(audits).toHaveLength(1);

    const events = eventsOf(h.live, "tools.catalog.published").length;
    const again = await service.publish(first, undefined, actor);
    expect(again).toEqual({ ...published, changed: false });
    expect(eventsOf(h.live, "tools.catalog.published")).toHaveLength(events);

    const second = catalogOf("0.20.0", [tool("cm.analyze")]);
    const replaced = await service.publish(second, undefined, actor);
    expect(replaced).toMatchObject({ version: "0.20.0", changed: true });
    expect(replaced.checksum).not.toBe(checksum);
    const rows = await h.db.select().from(toolCatalogs);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.version).toBe("0.20.0");
    expect(await service.state()).toMatchObject({ version: "0.20.0", checksum: replaced.checksum });
  });

  it("refuses a checksum that does not match, an invalid catalogue and one over 512 KiB", async () => {
    const wrong = await rejection(service.publish(catalogOf("1.0.0"), "a".repeat(64), actor));
    expect(wrong.status).toBe(400);
    expect(wrong.code).toBe("validation_failed");

    const unlisted = await rejection(
      service.publish(catalogOf("1.0.0", [tool("cm.music", "nowhere")]), undefined, actor),
    );
    expect(unlisted.status).toBe(400);

    const huge = catalogOf("1.0.0");
    huge.tools = Array.from({ length: 300 }, (_, index) => ({
      ...tool(`cm.tool-${index}`),
      descriptionMd: "x".repeat(4_000),
    }));
    expect((await rejection(service.publish(huge, undefined, actor))).status).toBe(400);
    expect(await service.state()).toMatchObject({ version: "0.20.0" });
  });

  it("serves runnable tools with their argument schema and a workspace's usage by tool name", async () => {
    const { itemId: first } = await insertItem(h, { workspaceId });
    const { itemId: second } = await insertItem(h, { workspaceId });
    const report = (itemId: string, steps: ProgressReportInput["steps"]) =>
      ProgressReportSchema.parse({
        itemId,
        source: "content-machine",
        path: `brands/unfolded/content/${itemId.slice(0, 8)}`,
        steps,
        revision: 1,
        reportedAt: "2026-11-24T10:00:00.000Z",
      });
    await progressServiceFor(h.deps).report(workspaceId, [
      report(first, [
        { key: "voice", status: "done", tool: "cm say", finishedAt: "2026-11-25T10:00:00.000Z" },
        { key: "checks", status: "done", tool: "cm reel check output/final.mp4" },
      ]),
      report(second, [
        { key: "voice", status: "done", tool: "cm say --voice owner" },
        { key: "render", status: "done", tool: "node build.mjs" },
      ]),
    ]);

    const response = await call(h, "GET", `/api/tools?workspaceId=${workspaceId}`);
    expect(response.status).toBe(200);
    const { catalog } = ToolCatalogResponseSchema.parse(await response.json());
    if (catalog === null) throw new Error("no catalogue");
    expect(catalog).toMatchObject({ source: "content-machine", version: "0.20.0" });
    const byId = new Map(catalog.tools.map((entry) => [entry.id, entry]));
    expect(byId.get("cm.decode")).toMatchObject({
      runnable: true,
      argsSchema: toolArgsJsonSchema("cm.decode"),
    });
    expect(byId.get("cm.say")).toMatchObject({
      usage: "cm say",
      runnable: false,
      argsSchema: null,
      used: { items: 2, lastUsedAt: "2026-11-25T10:00:00.000Z" },
    });
    expect(byId.get("cm.reel.check")?.used).toEqual({
      items: 1,
      lastUsedAt: "2026-11-24T10:00:00.000Z",
    });
    expect(byId.get("cm.download")?.used).toEqual({ items: 0, lastUsedAt: null });
    expect(catalog.groups[0]?.description).toBe("Fetch <posts> & decode.");

    const plain = ToolCatalogResponseSchema.parse(
      await (await call(h, "GET", "/api/tools")).json(),
    );
    expect(plain.catalog?.tools.every((entry) => entry.used === null)).toBe(true);

    expect((await call(h, "GET", `/api/tools?workspaceId=${randomUUID()}`)).status).toBe(404);
    const invalid = await call(h, "GET", "/api/tools?workspaceId=nope");
    expect(invalid.status).toBe(400);
    expect(await errorCode(invalid)).toBe("validation_failed");
    expect((await h.t.app.request("/api/tools")).status).toBe(401);
  });

  it("matches a reported tool name to the longest command path on word boundaries", () => {
    const ids = ["cm.reel", "cm.reel.check", "cm.say", "cm.sfx"];
    expect(matchToolName("cm reel check out.mp4", ids)).toBe("cm.reel.check");
    expect(matchToolName("cm reel zones", ids)).toBe("cm.reel");
    expect(matchToolName("cm sayings", ids)).toBeNull();
    expect(matchToolName("node build.mjs", ids)).toBeNull();
  });
});
