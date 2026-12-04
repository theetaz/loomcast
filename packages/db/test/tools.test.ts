import { rmSync } from "node:fs";
import { type SkillMeta, SkillMetaSchema, type ToolCatalog } from "@loomcast/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrate";
import { skills, toolCatalogs } from "../src/schema";
import { createTestDb, type TestDb } from "../src/testing";
import { insertLegacySkill, insertSkill, insertUser, PG, pgError } from "./fixtures";
import { migrateFolder, migrationsUpTo } from "./upgrade";

const CATALOG: ToolCatalog = {
  source: "content-machine",
  version: "0.19.0",
  groups: [{ id: "analyze", title: "Analyse", description: "Shot by shot." }],
  tools: [],
  dependencies: [],
};

describe("tool catalogues", () => {
  let testDb: TestDb;

  beforeAll(async () => {
    testDb = await createTestDb();
  });

  afterAll(async () => {
    await testDb.drop();
  });

  it("keep one catalogue per known source, with a hex checksum", async () => {
    const user = await insertUser(testDb.db);
    const values = {
      source: "content-machine",
      version: "0.19.0",
      checksum: "a".repeat(64),
      catalog: CATALOG,
      publishedByUser: user.id,
    };
    const [row] = await testDb.db.insert(toolCatalogs).values(values).returning();
    expect(row?.catalog).toEqual(CATALOG);
    expect(row?.publishedAt).toBeInstanceOf(Date);
    expect(await pgError(testDb.db.insert(toolCatalogs).values(values))).toEqual({
      code: PG.uniqueViolation,
      constraint: "tool_catalogs_source_uq",
    });
    expect(
      await pgError(testDb.db.insert(toolCatalogs).values({ ...values, source: "other" })),
    ).toEqual({ code: PG.checkViolation, constraint: "tool_catalogs_source_ck" });
    await testDb.db.delete(toolCatalogs);
    expect(
      await pgError(testDb.db.insert(toolCatalogs).values({ ...values, checksum: "A".repeat(64) })),
    ).toEqual({ code: PG.checkViolation, constraint: "tool_catalogs_checksum_ck" });
  });

  it("give every skill an empty manifest meta until one is published", async () => {
    const { skill } = await insertSkill(testDb.db, "build-ladder");
    expect(skill.meta).toEqual({});
    expect(SkillMetaSchema.parse(skill.meta).produces).toBeNull();
    const meta: Partial<SkillMeta> = {
      produces: { type: "script", label: "Build Ladder script" },
      stages: ["script"],
    };
    await testDb.db.update(skills).set({ meta }).where(eq(skills.id, skill.id));
    const [stored] = await testDb.db.select().from(skills).where(eq(skills.id, skill.id));
    expect(stored?.meta).toEqual(meta);
  });
});

describe("the skill meta migration on a database of the previous release", () => {
  let testDb: TestDb;
  let folder: string;

  beforeAll(async () => {
    testDb = await createTestDb({ empty: true });
    folder = migrationsUpTo("0023_add_tool_run_job");
    await migrateFolder(testDb.url, folder);
  });

  afterAll(async () => {
    await testDb.drop();
    rmSync(folder, { recursive: true, force: true });
  });

  it("keeps existing skills and gives them an empty meta", async () => {
    const { skillId } = await insertLegacySkill(testDb.db, "voiceover");
    await migrate(testDb.url);
    const [skill] = await testDb.db.select().from(skills).where(eq(skills.id, skillId));
    expect(skill).toMatchObject({ name: "voiceover", meta: {} });
  });
});
