import { z } from "zod";
import { IdSchema, JsonObjectSchema, TimestampSchema } from "../common";
import { ToolIdSchema } from "../studio/tools";
import { utf8ByteLength } from "../util/utf8";

// The tools catalogue: every command production uses, published from Content Machine
// (`cm tools sync`, through `tool.publish_catalog`) and never typed into Loomcast. Phase 1 has one
// source, `content-machine`.

/** Largest catalogue, serialised as JSON, in UTF-8 bytes. */
export const TOOL_CATALOG_MAX_BYTES = 512 * 1024;

export const TOOL_CATALOG_SOURCES = ["content-machine"] as const;
export const ToolCatalogSourceSchema = z.enum(TOOL_CATALOG_SOURCES);
export type ToolCatalogSource = (typeof TOOL_CATALOG_SOURCES)[number];

export const TOOL_FLAG_TYPES = ["bool", "string", "int", "float", "list"] as const;
export const ToolFlagTypeSchema = z.enum(TOOL_FLAG_TYPES);

/** `done` commands work; `planned` ones are listed, dimmed, and cannot run. */
export const TOOL_STATUSES = ["done", "planned"] as const;
export const ToolStatusSchema = z.enum(TOOL_STATUSES);
export type ToolStatus = (typeof TOOL_STATUSES)[number];

export const TOOL_DEPENDENCY_KINDS = ["binary", "model", "service", "library"] as const;
export const ToolDependencyKindSchema = z.enum(TOOL_DEPENDENCY_KINDS);
export type ToolDependencyKind = (typeof TOOL_DEPENDENCY_KINDS)[number];

export const ToolFlagSchema = z.object({
  /** Without dashes, such as `no-ocr`. */
  name: z.string().max(40),
  short: z.string().max(4).nullable(),
  type: ToolFlagTypeSchema,
  default: z.string().max(200).nullable(),
  description: z.string().max(500),
});
export type ToolFlag = z.infer<typeof ToolFlagSchema>;

/** One usage line, such as `cm analyze <url|item-dir|video-file>`. */
const ToolUsageLineSchema = z.string().max(200);

export const ToolSubcommandSchema = z.object({
  id: ToolIdSchema,
  usage: ToolUsageLineSchema,
  summary: z.string().max(300),
});
export type ToolSubcommand = z.infer<typeof ToolSubcommandSchema>;

/** One command of the catalogue. */
export const ToolEntrySchema = z.object({
  id: ToolIdSchema,
  usage: ToolUsageLineSchema,
  aliases: z.array(z.string().max(40)).max(8),
  /** The group's id, such as `download`. */
  group: z.string().max(60),
  status: ToolStatusSchema,
  summary: z.string().max(300),
  descriptionMd: z.string().max(4_000).nullable(),
  flags: z.array(ToolFlagSchema).max(60),
  subcommands: z.array(ToolSubcommandSchema).max(40),
  /** The files it writes, such as `analysis/workflow.md`. */
  outputs: z.array(z.string().max(200)).max(30),
  /** Ids of the dependencies it needs, such as `ffmpeg`. */
  needs: z.array(z.string().max(60)).max(12),
  /** Its doc page in the source repository, such as `docs/analyze.md`. */
  docs: z.string().max(200).nullable(),
});
export type ToolEntry = z.infer<typeof ToolEntrySchema>;

/** An engine, model, service or library the commands need. */
export const ToolDependencySchema = z.object({
  id: z.string().max(60),
  name: z.string().max(80),
  kind: ToolDependencyKindSchema,
  summary: z.string().max(300),
  usedBy: z.array(ToolIdSchema).max(60),
  url: z.url().nullable(),
});
export type ToolDependency = z.infer<typeof ToolDependencySchema>;

export const ToolGroupSchema = z.object({
  id: z.string().max(60),
  title: z.string().max(80),
  description: z.string().max(300),
});
export type ToolGroup = z.infer<typeof ToolGroupSchema>;

/** What a source publishes: at most 512 KiB, unique tool ids, each in a listed group. */
export const ToolCatalogSchema = z
  .object({
    source: ToolCatalogSourceSchema,
    /** The source's version, such as `cm 0.19.0`'s `0.19.0`. */
    version: z.string().min(1).max(64),
    groups: z.array(ToolGroupSchema).max(20),
    tools: z.array(ToolEntrySchema).max(300),
    dependencies: z.array(ToolDependencySchema).max(80),
  })
  .superRefine((catalog, ctx) => {
    const groups = new Set(catalog.groups.map((group) => group.id));
    const seen = new Set<string>();
    catalog.tools.forEach((tool, index) => {
      if (seen.has(tool.id)) {
        ctx.addIssue({
          code: "custom",
          message: "Tool ids must not repeat",
          path: ["tools", index],
        });
      }
      seen.add(tool.id);
      if (!groups.has(tool.group)) {
        ctx.addIssue({
          code: "custom",
          message: `Group ${tool.group} is not listed`,
          path: ["tools", index, "group"],
        });
      }
    });
    if (utf8ByteLength(JSON.stringify(catalog)) > TOOL_CATALOG_MAX_BYTES) {
      ctx.addIssue({ code: "custom", message: "A tool catalogue is at most 512 KiB" });
    }
  });
export type ToolCatalog = z.infer<typeof ToolCatalogSchema>;
export type ToolCatalogInput = z.input<typeof ToolCatalogSchema>;

/** Lowercase hex SHA-256 of the catalogue as published; the same checksum again is a no-op. */
export const ToolCatalogChecksumSchema = z.string().regex(/^[a-f0-9]{64}$/);

/** Characters Go's `encoding/json` writes as `\u` escapes (HTML-safe output). */
const GO_ESCAPED = /[<>&\u2028\u2029]/g;

/**
 * The text a catalogue checksum is the SHA-256 of (UTF-8 bytes): the compact JSON of the parsed
 * catalogue, keys in schema order, with `<`, `>`, `&`, U+2028 and U+2029 written as `\u` escapes.
 * That is byte for byte what `cm tools sync` hashes and sends (Go's `json.Marshal` of the same
 * fields in the same order), so the server can check the checksum it is given. Those characters
 * can only occur inside JSON strings, where the escape means the same character.
 */
export function toolCatalogChecksumInput(catalog: ToolCatalog): string {
  return JSON.stringify(catalog).replace(
    GO_ESCAPED,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** `GET /api/tools`: with `workspaceId`, each tool also says how that workspace used it. */
export const ToolCatalogQuerySchema = z.object({
  workspaceId: IdSchema.optional(),
});
export type ToolCatalogQuery = z.infer<typeof ToolCatalogQuerySchema>;

/** How a workspace's progress reports used a tool, matched on its name (`cm say`). */
export const ToolCatalogUsageSchema = z.object({
  items: z.number().int().min(0),
  lastUsedAt: TimestampSchema.nullable(),
});
export type ToolCatalogUsage = z.infer<typeof ToolCatalogUsageSchema>;

/** A catalogue tool as served: whether it runs from the platform, and its arguments when so. */
export const ToolCatalogToolSchema = ToolEntrySchema.extend({
  /** Its id is one of `RUNNABLE_TOOLS`. */
  runnable: z.boolean(),
  /** The runnable tool's arguments as JSON Schema, for the Run form; null otherwise. */
  argsSchema: JsonObjectSchema.nullable(),
  /**
   * How the named workspace used it; null without a workspace. Not `usage`, which stays the
   * entry's usage line.
   */
  used: ToolCatalogUsageSchema.nullable(),
});
export type ToolCatalogTool = z.infer<typeof ToolCatalogToolSchema>;

export const PublishedToolCatalogSchema = z.object({
  source: ToolCatalogSourceSchema,
  version: z.string(),
  checksum: ToolCatalogChecksumSchema,
  publishedAt: TimestampSchema,
  groups: z.array(ToolGroupSchema),
  tools: z.array(ToolCatalogToolSchema),
  dependencies: z.array(ToolDependencySchema),
});
export type PublishedToolCatalog = z.infer<typeof PublishedToolCatalogSchema>;

/** The catalogue, or null before the first `cm tools sync --yes`. */
export const ToolCatalogResponseSchema = z.object({
  catalog: PublishedToolCatalogSchema.nullable(),
});
export type ToolCatalogResponse = z.infer<typeof ToolCatalogResponseSchema>;
