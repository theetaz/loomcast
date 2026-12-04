import { z } from "zod";

/**
 * Each job type belongs to one concurrency class. The studio agent advertises free credits per
 * class, and the dispatcher assigns a job only while its class has a credit left. `tool` runs
 * `cm` for studio projects, so an analysis, a chat turn and a render never wait for each other.
 */
export const CONCURRENCY_CLASSES = ["producer", "render", "tool"] as const;
export const ConcurrencyClassSchema = z.enum(CONCURRENCY_CLASSES);
export type ConcurrencyClass = (typeof CONCURRENCY_CLASSES)[number];

/**
 * Free job slots per concurrency class. An agent built before the `tool` class sends no `tool`
 * credits, which read as 0, so it is never handed a `tool.run` job.
 */
export const CreditsSchema = z.object({
  producer: z.number().int().min(0).max(64),
  render: z.number().int().min(0).max(64),
  tool: z.number().int().min(0).max(64).default(0),
});
export type Credits = z.infer<typeof CreditsSchema>;
export type CreditsInput = z.input<typeof CreditsSchema>;
