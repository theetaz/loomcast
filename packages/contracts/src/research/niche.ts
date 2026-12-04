import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common";

// A workspace's niche: the anchor of every relevance score (spec 5b, 5g). One row per workspace
// (`workspace_niches`); a workspace without one answers the empty niche.

export const NICHE_LIMITS = {
  statement: 500,
  keywords: 20,
  keyword: 60,
  topics: 20,
  topic: 80,
  audience: 300,
  exclusions: 20,
  exclusion: 80,
} as const;

const words = (max: number, each: number) =>
  z
    .array(z.string().trim().min(1).max(each))
    .max(max)
    .refine((list) => new Set(list.map((word) => word.toLowerCase())).size === list.length, {
      message: "Name each one once",
    });

export const WorkspaceNicheSchema = z.object({
  workspaceId: IdSchema,
  /** "3D explainers of how machines work"; null until set. */
  statement: z.string().nullable(),
  keywords: z.array(z.string()),
  topics: z.array(z.string()),
  audience: z.string().nullable(),
  exclusions: z.array(z.string()),
  /** The user who last saved it; null for the empty niche. */
  updatedBy: IdSchema.nullable(),
  updatedAt: TimestampSchema.nullable(),
});
export type WorkspaceNiche = z.infer<typeof WorkspaceNicheSchema>;

/** `niche.put` replaces the whole niche. A change queues `research.recompute`. */
export const PutWorkspaceNicheRequestSchema = z.object({
  statement: z.string().trim().max(NICHE_LIMITS.statement).nullable(),
  keywords: words(NICHE_LIMITS.keywords, NICHE_LIMITS.keyword),
  topics: words(NICHE_LIMITS.topics, NICHE_LIMITS.topic),
  audience: z.string().trim().max(NICHE_LIMITS.audience).nullable(),
  exclusions: words(NICHE_LIMITS.exclusions, NICHE_LIMITS.exclusion),
});
export type PutWorkspaceNicheRequest = z.infer<typeof PutWorkspaceNicheRequestSchema>;
