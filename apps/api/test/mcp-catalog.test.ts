import { randomUUID } from "node:crypto";
import { catalogTools, ToolCatalogSchema, toolArgsJsonSchema } from "@loomcast/contracts";
import { workspaces } from "@loomcast/db";
import { createTestDb, type TestDb } from "@loomcast/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import cmFixture from "../../../packages/contracts/test/cm-tool-catalog.fixture.json";
import {
  connectClient,
  issueJobToken,
  issueToken,
  type McpTestServer,
  startMcpTestServer,
} from "./mcp-support";
import { insertItem, type PipelineHarness } from "./pipeline-support";
import { insertUser } from "./support";

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

let testDb: TestDb;
let server: McpTestServer;
let userId: string;
let workspaceId: string;
let workspaceSlug: string;
let writer: Client;
let reader: Client;
let job: Client;

beforeAll(async () => {
  testDb = await createTestDb();
  server = await startMcpTestServer(testDb.db);
  userId = (await insertUser(testDb.db)).id;
  workspaceSlug = `catalog-${randomUUID().slice(0, 8)}`;
  const [workspace] = await testDb.db
    .insert(workspaces)
    .values({ slug: workspaceSlug, name: "Catalog", createdBy: userId })
    .returning();
  if (workspace === undefined) throw new Error("workspace was not inserted");
  workspaceId = workspace.id;
  writer = await connectClient(
    server.url,
    (await issueToken(server.deps, userId, ["mcp:read", "mcp:write"])).secret,
  );
  reader = await connectClient(
    server.url,
    (await issueToken(server.deps, userId, ["mcp:read"])).secret,
  );
  job = await connectClient(
    server.url,
    (await issueJobToken(testDb.db, { userId, workspaceId, scopes: ["mcp:read", "mcp:write"] }))
      .secret,
  );
});

afterAll(async () => {
  for (const client of [writer, reader, job]) {
    await client?.close();
  }
  await server?.close();
  await testDb?.drop();
});

function textOf(result: CallResult): string {
  const [first] = result.content as { type: string; text: string }[];
  return first?.text ?? "";
}

function expectOk(result: CallResult): void {
  expect(result.isError, textOf(result)).toBeFalsy();
}

function expectError(result: CallResult, code: string): void {
  expect(result.isError).toBe(true);
  expect(textOf(result).startsWith(`${code}: `), textOf(result)).toBe(true);
}

describe("tool catalogue tools", () => {
  it("answers an empty state before the first publish", async () => {
    const result = await reader.callTool({ name: "tool.list", arguments: {} });
    expectOk(result);
    expect(catalogTools["tool.list"].output.parse(result.structuredContent)).toEqual({
      source: "content-machine",
      version: null,
      checksum: null,
      publishedAt: null,
      tools: [],
    });
    expect(textOf(result)).toContain("cm tools sync --yes");
  });

  it("takes what cm tools sync sends, checksum verified, and the same checksum again is a no-op", async () => {
    // The catalogue and checksum exactly as Content Machine's Go code wrote them.
    const args = { catalog: JSON.parse(cmFixture.json), checksum: cmFixture.checksum };
    const first = await writer.callTool({ name: "tool.publish_catalog", arguments: args });
    expectOk(first);
    const published = catalogTools["tool.publish_catalog"].output.parse(first.structuredContent);
    expect(published).toMatchObject({
      source: "content-machine",
      version: "1.2.3",
      checksum: cmFixture.checksum,
      changed: true,
    });

    const second = await writer.callTool({ name: "tool.publish_catalog", arguments: args });
    expectOk(second);
    expect(second.structuredContent).toEqual({ ...published, changed: false });
    expect(textOf(second)).toContain("nothing changed");

    const listed = await job.callTool({ name: "tool.list", arguments: {} });
    expectOk(listed);
    const output = catalogTools["tool.list"].output.parse(listed.structuredContent);
    expect(output).toMatchObject({
      version: "1.2.3",
      checksum: cmFixture.checksum,
      publishedAt: published.publishedAt,
    });
    expect(output.tools.map((tool) => tool.id)).toEqual(
      ToolCatalogSchema.parse(JSON.parse(cmFixture.json)).tools.map((tool) => tool.id),
    );
    expect(output.tools[0]).toMatchObject({ id: "cm.fetch", usage: "cm fetch <url>..." });
  });

  it("refuses a wrong checksum, readers and job tokens", async () => {
    const args = { catalog: JSON.parse(cmFixture.json), checksum: "0".repeat(64) };
    expectError(
      await writer.callTool({ name: "tool.publish_catalog", arguments: args }),
      "validation_failed",
    );
    const valid = { catalog: JSON.parse(cmFixture.json), checksum: cmFixture.checksum };
    expectError(
      await reader.callTool({ name: "tool.publish_catalog", arguments: valid }),
      "forbidden",
    );
    expectError(
      await job.callTool({ name: "tool.publish_catalog", arguments: valid }),
      "forbidden",
    );
  });

  it("filters by group and text, and marks runnable tools with their arguments", async () => {
    const catalog = {
      source: "content-machine",
      version: "2.0.0",
      groups: [
        { id: "download", title: "Download & decode", description: "Fetch." },
        { id: "audio", title: "Audio", description: "Voices." },
      ],
      tools: ["cm.download", "cm.decode", "cm.say"].map((id) => ({
        id,
        usage: id.replaceAll(".", " "),
        aliases: [],
        group: id === "cm.say" ? "audio" : "download",
        status: "done",
        summary: id === "cm.say" ? "Speaks text." : "Gets posts.",
        descriptionMd: null,
        flags: [],
        subcommands: [],
        outputs: [],
        needs: [],
        docs: null,
      })),
      dependencies: [],
    };
    expectOk(await writer.callTool({ name: "tool.publish_catalog", arguments: { catalog } }));

    const audio = catalogTools["tool.list"].output.parse(
      (await reader.callTool({ name: "tool.list", arguments: { group: "audio" } }))
        .structuredContent,
    );
    expect(audio.tools.map((tool) => tool.id)).toEqual(["cm.say"]);
    expect(audio.tools[0]).toMatchObject({ runnable: false, argsSchema: null });

    const decode = catalogTools["tool.list"].output.parse(
      (await reader.callTool({ name: "tool.list", arguments: { q: "DECODE" } })).structuredContent,
    );
    expect(decode.tools).toEqual([
      expect.objectContaining({
        id: "cm.decode",
        runnable: true,
        argsSchema: toolArgsJsonSchema("cm.decode"),
      }),
    ]);
  });
});

describe("skill.list", () => {
  it("lists skills with what they produce, filtered, with a named workspace's usage", async () => {
    const manifest = (name: string, type: string, origin = "ours") => [
      { path: "SKILL.md", content: `# ${name}` },
      {
        path: "skill.json",
        content: JSON.stringify({
          name,
          kind: "skill",
          description: `About ${name}.`,
          produces: { type, label: type },
          stages: ["script"],
          tools: ["cm.say"],
          origin,
        }),
      },
    ];
    const reel = `${workspaceSlug}-reel`;
    const publish = async (name: string, type: string, origin?: string) =>
      expectOk(
        await writer.callTool({
          name: "skill.publish",
          arguments: { name, kind: "skill", files: manifest(name, type, origin) },
        }),
      );
    await publish(reel, "reel");
    await publish("ladder", "script");
    await publish("browser", "automation", "upstream");

    const all = catalogTools["skill.list"].output.parse(
      (await reader.callTool({ name: "skill.list", arguments: {} })).structuredContent,
    );
    expect(all.items.map((skill) => [skill.name, skill.scope, skill.usage])).toEqual([
      ["browser", "vendor", null],
      [reel, "workspace", null],
      ["ladder", "shared", null],
    ]);

    const scripts = catalogTools["skill.list"].output.parse(
      (await reader.callTool({ name: "skill.list", arguments: { produces: "script" } }))
        .structuredContent,
    );
    expect(scripts.items.map((skill) => skill.name)).toEqual(["ladder"]);

    // An item of the workspace whose progress used the reel skill.
    const { itemId } = await insertItem({ db: testDb.db, userId } as unknown as PipelineHarness, {
      workspaceId,
    });
    expectOk(
      await writer.callTool({
        name: "progress.report",
        arguments: {
          workspace: workspaceId,
          items: [
            {
              itemId,
              source: "content-machine",
              path: "brands/x/content/y",
              steps: [{ key: "script", status: "done", skill: reel }],
              revision: 1,
              reportedAt: "2026-11-24T10:00:00.000Z",
            },
          ],
        },
      }),
    );
    const bySlug = await reader.callTool({
      name: "skill.list",
      arguments: { workspaceId: workspaceSlug },
    });
    expectOk(bySlug);
    const mine = catalogTools["skill.list"].output.parse(bySlug.structuredContent);
    expect(mine.items.find((skill) => skill.name === reel)?.usage).toEqual({
      items: 1,
      lastUsedAt: "2026-11-24T10:00:00.000Z",
    });
    expect(textOf(bySlug)).toContain(`${reel} v1 (reel, workspace`);

    // A job token's calls are bound to its workspace, which adds its usage.
    const bound = catalogTools["skill.list"].output.parse(
      (await job.callTool({ name: "skill.list", arguments: {} })).structuredContent,
    );
    expect(bound.items.every((skill) => skill.usage !== null)).toBe(true);

    expectError(
      await reader.callTool({ name: "skill.list", arguments: { workspaceId: "no-such-ws" } }),
      "not_found",
    );
  });
});
