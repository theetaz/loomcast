import { z } from "zod";
import { SkillCatalogEntrySchema } from "../api/skills";
import {
  ToolCatalogChecksumSchema,
  ToolCatalogSchema,
  ToolCatalogSourceSchema,
  ToolStatusSchema,
} from "../api/tools";
import { JsonObjectSchema, TimestampSchema } from "../common";
import { SkillOutputTypeSchema } from "../pipeline/skills";
import { ToolIdSchema } from "../studio/tools";
import type { McpToolContract } from "./contract";
import { McpWorkspaceRefSchema } from "./research-tools";

export const ToolListInputSchema = z.object({
  q: z.string().trim().min(1).max(100).optional().describe("Matches ids, usage and summaries."),
  group: z.string().trim().min(1).max(60).optional().describe("A group id, such as download."),
});
export const ToolListOutputSchema = z.object({
  source: ToolCatalogSourceSchema,
  /** Null before a catalogue is published. */
  version: z.string().nullable(),
  /** The stored catalogue's checksum, so `cm tools sync` publishes only a change; null before. */
  checksum: ToolCatalogChecksumSchema.nullable(),
  publishedAt: TimestampSchema.nullable(),
  tools: z.array(
    z.object({
      id: ToolIdSchema,
      usage: z.string(),
      group: z.string(),
      status: ToolStatusSchema,
      summary: z.string(),
      /** Whether studio.run_tool can run it on a studio Mac. */
      runnable: z.boolean(),
      /** The arguments studio.run_tool takes for it, as JSON Schema; null when not runnable. */
      argsSchema: JsonObjectSchema.nullable(),
    }),
  ),
});
export type ToolListOutput = z.infer<typeof ToolListOutputSchema>;

export const ToolPublishCatalogInputSchema = z.object({
  catalog: ToolCatalogSchema,
  checksum: ToolCatalogChecksumSchema.optional().describe(
    "SHA-256 of the catalogue as sent (see toolCatalogChecksumInput); checked when given.",
  ),
});
export const ToolPublishCatalogOutputSchema = z.object({
  source: ToolCatalogSourceSchema,
  version: z.string(),
  checksum: ToolCatalogChecksumSchema,
  /** False when the stored catalogue already had this checksum; nothing changed. */
  changed: z.boolean(),
  publishedAt: TimestampSchema,
});
export type ToolPublishCatalogOutput = z.infer<typeof ToolPublishCatalogOutputSchema>;

export const SkillListInputSchema = z.object({
  produces: SkillOutputTypeSchema.optional().describe("Only skills that produce this type."),
  workspaceId: McpWorkspaceRefSchema.optional().describe(
    "Adds how this workspace used each skill and files its own skills as workspace skills.",
  ),
});
export const SkillListOutputSchema = z.object({ items: z.array(SkillCatalogEntrySchema) });
export type SkillListOutput = z.infer<typeof SkillListOutputSchema>;

/** The tool and skill catalogues served on `/mcp`. */
export const catalogTools = {
  "tool.list": {
    name: "tool.list",
    scope: "mcp:read",
    jobTokens: "allow",
    workspaceBinding: "none",
    description:
      "The tools catalogue published from Content Machine: every cm command with its usage, group, status and summary, whether studio.run_tool can run it, and its arguments as JSON Schema when it can. Filter with q or group.",
    input: ToolListInputSchema,
    output: ToolListOutputSchema,
  },
  "tool.publish_catalog": {
    name: "tool.publish_catalog",
    scope: "mcp:write",
    jobTokens: "deny",
    workspaceBinding: "none",
    description:
      "Replace the tools catalogue of a source (cm tools sync --yes). At most 512 KiB; publishing the same catalogue again changes nothing.",
    input: ToolPublishCatalogInputSchema,
    output: ToolPublishCatalogOutputSchema,
  },
  "skill.list": {
    name: "skill.list",
    scope: "mcp:read",
    jobTokens: "allow",
    workspaceBinding: "input",
    description:
      "The published skills with what each produces, its stages, the tools it uses and its scope (workspace, shared or vendor). Filter with produces; name a workspace to add its usage.",
    input: SkillListInputSchema,
    output: SkillListOutputSchema,
  },
} as const satisfies Record<string, McpToolContract>;

export type CatalogToolName = keyof typeof catalogTools;
