import { z } from "zod";
import { JobErrorSchema } from "../api/jobs";
import { IdSchema, TimestampSchema } from "../common";
import { REFERENCE_URL_MAX_LENGTH } from "../util/reference-url";
import { IntelDepthSchema } from "./intel";
import { RESEARCH_SCAN_LIMITS } from "./limits";
import { ResearchTaskSchema } from "./task";

// A scan is "Scan now" on a page (a `list` task, then `extract` for the picks, then the report) or
// a refresh (a `list` task, then `extract` for new breakouts under the page's policy). Its status
// is derived from its tasks under a row lock; one active scan per page.

/** `listing → extracting n/m → reporting → done | partial | failed | cancelled`. */
export const RESEARCH_SCAN_STATUSES = [
  "listing",
  "extracting",
  "reporting",
  "done",
  "partial",
  "failed",
  "cancelled",
] as const;
export const ResearchScanStatusSchema = z.enum(RESEARCH_SCAN_STATUSES);
export type ResearchScanStatus = (typeof RESEARCH_SCAN_STATUSES)[number];

export const ACTIVE_RESEARCH_SCAN_STATUSES = [
  "listing",
  "extracting",
  "reporting",
] as const satisfies readonly ResearchScanStatus[];

export function isActiveResearchScanStatus(status: ResearchScanStatus): boolean {
  return (ACTIVE_RESEARCH_SCAN_STATUSES as readonly ResearchScanStatus[]).includes(status);
}

/** `scan` is "Scan now"; `refresh` is a scheduled or "Refresh now" listing. */
export const RESEARCH_SCAN_KINDS = ["scan", "refresh"] as const;
export const ResearchScanKindSchema = z.enum(RESEARCH_SCAN_KINDS);
export type ResearchScanKind = (typeof RESEARCH_SCAN_KINDS)[number];

const LinksSchema = z
  .array(z.string().trim().min(1).max(REFERENCE_URL_MAX_LENGTH))
  .min(1)
  .max(RESEARCH_SCAN_LIMITS.links);

/** What the scan was asked to do: the top N by outlier at a depth, or exactly these links. */
export const ResearchScanRequestedSchema = z.object({
  topN: z.number().int().min(1).max(RESEARCH_SCAN_LIMITS.topNMax),
  depth: IntelDepthSchema,
  links: LinksSchema.optional(),
});

export const ResearchScanCountsSchema = z.object({
  listed: z.number().int().min(0),
  picked: z.number().int().min(0),
  extracted: z.number().int().min(0),
  failed: z.number().int().min(0),
});
export type ResearchScanCounts = z.infer<typeof ResearchScanCountsSchema>;

export const ResearchScanSchema = z.object({
  id: IdSchema,
  workspaceId: IdSchema,
  pageId: IdSchema,
  kind: ResearchScanKindSchema,
  status: ResearchScanStatusSchema,
  requested: ResearchScanRequestedSchema,
  counts: ResearchScanCountsSchema,
  /** The page report note `kb.competitor_report` wrote, once it did. */
  reportEntryId: IdSchema.nullable(),
  error: JobErrorSchema.nullable(),
  createdAt: TimestampSchema,
  finishedAt: TimestampSchema.nullable(),
});
export type ResearchScan = z.infer<typeof ResearchScanSchema>;

/** The active scan of a page, for its header and its row. */
export const ResearchScanSummarySchema = ResearchScanSchema.pick({
  id: true,
  kind: true,
  status: true,
  counts: true,
  createdAt: true,
});
export type ResearchScanSummary = z.infer<typeof ResearchScanSummarySchema>;

/** `research.scans.get`: the scan with its tasks, oldest first. */
export const ResearchScanDetailSchema = z.object({
  scan: ResearchScanSchema,
  tasks: z.array(ResearchTaskSchema),
});
export type ResearchScanDetail = z.infer<typeof ResearchScanDetailSchema>;

/**
 * `research.pages.scan`. `409 conflict` with `reason: "scan_in_progress"` while the page has an
 * active scan. Facebook pages need `links` (`400` without).
 */
export const CreateResearchScanRequestSchema = z.object({
  topN: z
    .number()
    .int()
    .min(1)
    .max(RESEARCH_SCAN_LIMITS.topNMax)
    .default(RESEARCH_SCAN_LIMITS.topNDefault),
  depth: IntelDepthSchema.default("full"),
  links: LinksSchema.optional(),
});
export type CreateResearchScanRequest = z.input<typeof CreateResearchScanRequestSchema>;
