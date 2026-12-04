import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";
import { PipelineStateSchema, PostFormatSchema, SkillKindSchema } from "../enums";
import { ProgressHealthSchema, ProgressStepKeySchema } from "../pipeline/progress";
import {
  SkillChecksumSchema,
  SkillFileSchema,
  SkillNameSchema,
  SkillOriginSchema,
  SkillProducesSchema,
  SkillScopeSchema,
  SkillVersionNumberSchema,
} from "../pipeline/skills";
import { ToolIdSchema } from "../studio/tools";
import { ItemPreviewSchema } from "./content";

/** A skill with its latest version. `description` comes from its `skill.json`. */
export const SkillSummarySchema = z.object({
  id: IdSchema,
  name: SkillNameSchema,
  kind: SkillKindSchema,
  description: z.string().nullable(),
  latestVersion: SkillVersionNumberSchema,
  checksum: SkillChecksumSchema,
  updatedAt: TimestampSchema,
});
export type SkillSummary = z.infer<typeof SkillSummarySchema>;

/** One published version, without its files. */
export const SkillVersionSummarySchema = z.object({
  skillId: IdSchema,
  name: SkillNameSchema,
  kind: SkillKindSchema,
  version: SkillVersionNumberSchema,
  /** SHA-256 of `skillChecksumInput(files)`. */
  checksum: SkillChecksumSchema,
  changelog: z.string().nullable(),
  fileCount: z.number().int().min(1),
  /** Total UTF-8 size of the file contents. */
  bytes: z.number().int().min(0),
  /** The user who published it, or null when it came from an MCP token without a user session. */
  publishedByUser: IdSchema.nullable(),
  publishedAt: TimestampSchema,
});
export type SkillVersionSummary = z.infer<typeof SkillVersionSummarySchema>;

/** One published version with its files. */
export const SkillVersionDetailSchema = SkillVersionSummarySchema.extend({
  files: z.array(SkillFileSchema),
});
export type SkillVersionDetail = z.infer<typeof SkillVersionDetailSchema>;

/** `GET /api/skills/:name`: the latest version unless `version` names one. */
export const GetSkillQuerySchema = z.object({
  version: z.coerce.number().int().min(1).optional(),
});
export type GetSkillQuery = z.infer<typeof GetSkillQuerySchema>;

/** The registry entry of a skill name seen in production progress. */
export const SkillRegistryRefSchema = z.object({
  kind: SkillKindSchema,
  description: z.string().nullable(),
  latestVersion: SkillVersionNumberSchema,
});
export type SkillRegistryRef = z.infer<typeof SkillRegistryRefSchema>;

/**
 * How a skill or tool name was used in reported production progress (`content_progress` steps).
 * `name` is the text the producer reported, so it need not be a registry name.
 */
export const ProgressNameUsageSchema = z.object({
  name: z.string(),
  /** Items with at least one step that used the name. */
  items: z.number().int().min(0),
  /** The steps it was used in, in step order. */
  steps: z.array(ProgressStepKeySchema),
  /** The latest finish or start time of those steps, else the latest report of their items. */
  lastUsedAt: TimestampSchema,
});
export type ProgressNameUsage = z.infer<typeof ProgressNameUsageSchema>;

/** A skill name used in production progress, with its registry entry when there is one. */
export const SkillUsageSchema = ProgressNameUsageSchema.extend({
  registry: SkillRegistryRefSchema.nullable(),
});
export type SkillUsage = z.infer<typeof SkillUsageSchema>;

/** A tool (a command such as `cm say`) used in production progress. */
export const ToolUsageSchema = ProgressNameUsageSchema;
export type ToolUsage = z.infer<typeof ToolUsageSchema>;

/** A recipe a format of the workspace names in its current rules (`rules.recipe`). */
export const FormatRecipeUsageSchema = z.object({
  formatId: IdSchema,
  formatName: z.string(),
  name: SkillNameSchema,
  /** The pinned version, or null for the latest. */
  version: SkillVersionNumberSchema.nullable(),
  registry: SkillRegistryRefSchema.nullable(),
});
export type FormatRecipeUsage = z.infer<typeof FormatRecipeUsageSchema>;

/**
 * `GET /api/workspaces/:workspaceId/skills`: the skills and tools the workspace's reported
 * progress used, most recently used first, and the recipes its formats name.
 */
export const WorkspaceSkillsSchema = z.object({
  workspaceId: IdSchema,
  skills: z.array(SkillUsageSchema),
  tools: z.array(ToolUsageSchema),
  recipes: z.array(FormatRecipeUsageSchema),
});
export type WorkspaceSkills = z.infer<typeof WorkspaceSkillsSchema>;

/** One item whose reported progress used a skill, for `GET /api/skills/:name/usage`. */
export const SkillUsageItemSchema = z.object({
  itemId: IdSchema,
  workspaceId: IdSchema,
  workspaceSlug: z.string(),
  workspaceName: z.string(),
  title: z.string(),
  itemState: PipelineStateSchema,
  /** The item's current production step and health (see `progressStage`). */
  stage: ProgressStepKeySchema,
  health: ProgressHealthSchema,
  /** The steps of this item that used the skill, in step order. */
  steps: z.array(ProgressStepKeySchema),
  lastUsedAt: TimestampSchema,
});
export type SkillUsageItem = z.infer<typeof SkillUsageItemSchema>;

/** `GET /api/skills`: with `workspaceId`, each skill also says how that workspace used it. */
export const ListSkillsQuerySchema = z.object({
  workspaceId: IdSchema.optional(),
});
export type ListSkillsQuery = z.infer<typeof ListSkillsQuerySchema>;

/** How a workspace used a skill: the items whose reported progress named it. */
export const SkillCatalogUsageSchema = z.object({
  items: z.number().int().min(0),
  lastUsedAt: TimestampSchema.nullable(),
});
export type SkillCatalogUsage = z.infer<typeof SkillCatalogUsageSchema>;

/** One Library item a skill produced, as a thumbnail of its card. */
export const SkillSampleThumbSchema = z.object({
  itemId: IdSchema,
  title: z.string(),
  format: PostFormatSchema,
  preview: ItemPreviewSchema.nullable(),
});
export type SkillSampleThumb = z.infer<typeof SkillSampleThumbSchema>;

/**
 * The fixed-height strip on a skill's card: up to four produced items for a post type, else a
 * short text excerpt of a declared sample; empty when the skill has no samples yet.
 */
export const SkillSampleStripSchema = z.object({
  thumbnails: z.array(SkillSampleThumbSchema).max(4),
  excerpt: z.string().max(400).nullable(),
  /** Items the skill produced in all, for "+14 made". */
  producedCount: z.number().int().min(0),
});
export type SkillSampleStrip = z.infer<typeof SkillSampleStripSchema>;

/**
 * A skill as the Skills catalogue lists it: the summary plus what its manifest declares, its
 * derived scope and, for a named workspace, its usage and sample strip. The added fields default
 * when left out, so an answer from a server that does not send them yet still reads.
 */
export const SkillCatalogEntrySchema = SkillSummarySchema.extend({
  produces: SkillProducesSchema.nullable().default(null),
  stages: z.array(ProgressStepKeySchema).default([]),
  tools: z.array(ToolIdSchema).default([]),
  inputs: z.array(z.string()).default([]),
  origin: SkillOriginSchema.nullable().default(null),
  scope: SkillScopeSchema.default("shared"),
  /** The workspace a `workspace` skill belongs to, by slug. */
  workspaceSlug: z.string().nullable().default(null),
  usage: SkillCatalogUsageSchema.nullable().default(null),
  sampleStrip: SkillSampleStripSchema.nullable().default(null),
});
export type SkillCatalogEntry = z.infer<typeof SkillCatalogEntrySchema>;

/** `GET /api/skills/:name/samples`: produced items of every workspace, or of one. */
export const SkillSamplesQuerySchema = z.object({
  workspaceId: IdSchema.optional(),
});
export type SkillSamplesQuery = z.infer<typeof SkillSamplesQuerySchema>;

/** A Library item whose reported progress named the skill in a step. */
export const SkillSampleItemSchema = z.object({
  itemId: IdSchema,
  workspaceId: IdSchema,
  workspaceSlug: z.string(),
  title: z.string(),
  format: PostFormatSchema,
  itemState: PipelineStateSchema,
  preview: ItemPreviewSchema.nullable(),
  /** The newest live post's link, once published. */
  permalink: z.url().nullable(),
  views: z.number().int().min(0).nullable(),
  publishedAt: TimestampSchema.nullable(),
  /** The steps of this item that used the skill, in step order. */
  steps: z.array(ProgressStepKeySchema),
  lastUsedAt: TimestampSchema,
});
export type SkillSampleItem = z.infer<typeof SkillSampleItemSchema>;

/** A sample `skill.json` declares, with the text of its file when it names one. */
export const SkillDeclaredSampleItemSchema = z.object({
  title: z.string(),
  path: z.string().nullable(),
  url: z.url().nullable(),
  text: z.string().nullable(),
});
export type SkillDeclaredSampleItem = z.infer<typeof SkillDeclaredSampleItemSchema>;

/** Produced items newest first (capped), then the declared samples in manifest order. */
export const SkillSamplesSchema = z.object({
  produced: z.array(SkillSampleItemSchema),
  declared: z.array(SkillDeclaredSampleItemSchema),
});
export type SkillSamples = z.infer<typeof SkillSamplesSchema>;
