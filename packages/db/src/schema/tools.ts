import { TOOL_CATALOG_SOURCES, type ToolCatalog } from "@loomcast/contracts";
import { sql } from "drizzle-orm";
import { char, check, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { apiTokens } from "./auth";
import { timestamptz, uuidPrimaryKey } from "./columns";
import { users } from "./users";

function inList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(", "));
}

/**
 * The tools catalogue of each source (phase 1: `content-machine`), as `tool.publish_catalog` last
 * stored it. One row per source, replaced on publish; `checksum` (lowercase hex SHA-256 of the
 * catalogue as published) makes publishing the same catalogue again a no-op.
 */
export const toolCatalogs = pgTable(
  "tool_catalogs",
  {
    id: uuidPrimaryKey(),
    source: text("source").notNull(),
    version: text("version").notNull(),
    checksum: char("checksum", { length: 64 }).notNull(),
    catalog: jsonb("catalog").$type<ToolCatalog>().notNull(),
    publishedByUser: uuid("published_by_user").references(() => users.id, {
      onDelete: "set null",
    }),
    /** The MCP token it was published with. */
    publishedByToken: uuid("published_by_token").references(() => apiTokens.id, {
      onDelete: "set null",
    }),
    publishedAt: timestamptz("published_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tool_catalogs_source_uq").on(t.source),
    check("tool_catalogs_source_ck", sql`${t.source} in (${inList(TOOL_CATALOG_SOURCES)})`),
    check("tool_catalogs_checksum_ck", sql`${t.checksum} ~ '^[0-9a-f]{64}$'`),
    check("tool_catalogs_version_ck", sql`length(${t.version}) between 1 and 64`),
  ],
);

export type ToolCatalogRow = typeof toolCatalogs.$inferSelect;
export type NewToolCatalogRow = typeof toolCatalogs.$inferInsert;
