import { z } from "zod";

/** Research > Ideas' address: `?day=YYYY-MM-DD` opens that day's ideas (the Activity feed links it). */
export const IdeasSearchSchema = z.object({
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
});
export type IdeasSearch = z.infer<typeof IdeasSearchSchema>;
