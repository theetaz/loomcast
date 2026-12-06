import { z } from "zod";

/**
 * A storyboard is a `data` artifact with the role `storyboard` (or `storyboard.<name>`) whose text
 * is this JSON: the beats of a short video in order, each with its time range, voiceover line,
 * on-screen text, what we see, the camera, the place and the effects, and optionally a frame of
 * the reference video and our own previs still (image artifacts of the same project, by id).
 *
 * The app reads it leniently: unknown fields are ignored and text fields may be left out. Text
 * that does not parse as a storyboard is shown as plain JSON instead.
 */
export const STUDIO_STORYBOARD_ROLE = "storyboard";

/** Whether an artifact is a storyboard to draw as one: `data` with the role `storyboard[.*]`. */
export function isStoryboardArtifact(artifact: { kind: string; role: string }): boolean {
  return (
    artifact.kind === "data" &&
    (artifact.role === STUDIO_STORYBOARD_ROLE ||
      artifact.role.startsWith(`${STUDIO_STORYBOARD_ROLE}.`))
  );
}

const line = z.string().max(4_000).default("");
const seconds = z.number().finite().min(0).max(36_000);

export const StudioStoryboardBeatSchema = z
  .object({
    id: z.union([z.string().min(1).max(80), z.number().int()]).transform(String),
    t0: seconds,
    t1: seconds,
    /** The voiceover line spoken over the beat. */
    vo: line,
    /** The on-screen text. */
    caption: line,
    /** What we see. */
    shot: line,
    /** The camera's move, angle or lens. */
    camera: line,
    environment: line,
    /** Effects and sound effects. */
    fx: line,
    /** A frame of the reference video: an image artifact of the same project. */
    refImageArtifactId: z.string().max(64).nullish(),
    /** Our previs still: an image artifact of the same project. */
    sketchImageArtifactId: z.string().max(64).nullish(),
    notes: z.string().max(4_000).nullish(),
  })
  .refine((beat) => beat.t1 >= beat.t0, { message: "A beat ends after it starts", path: ["t1"] });
export type StudioStoryboardBeat = z.infer<typeof StudioStoryboardBeatSchema>;

export const StudioStoryboardSchema = z.object({
  version: z.literal(1),
  title: z.string().max(300).default(""),
  /** The frame's shape as `width:height`; short videos are 9:16. */
  aspect: z
    .string()
    .regex(/^\d{1,4}:\d{1,4}$/)
    .default("9:16"),
  /** The video's length; left out, the end of the last beat. */
  totalSeconds: seconds.positive().optional(),
  beats: z.array(StudioStoryboardBeatSchema).min(1).max(200),
});
export type StudioStoryboard = z.infer<typeof StudioStoryboardSchema>;

/**
 * Reads a storyboard artifact's text: the storyboard, with `totalSeconds` filled in, or null when
 * the text is not JSON or not a storyboard.
 */
export function parseStudioStoryboard(
  text: string,
): (StudioStoryboard & { totalSeconds: number; ratio: number }) | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = StudioStoryboardSchema.safeParse(value);
  if (!parsed.success) return null;
  const storyboard = parsed.data;
  const end = Math.max(...storyboard.beats.map((beat) => beat.t1));
  const [width, height] = storyboard.aspect.split(":").map(Number);
  const ratio = width && height ? width / height : 9 / 16;
  return {
    ...storyboard,
    totalSeconds: Math.max(storyboard.totalSeconds ?? 0, end),
    ratio,
  };
}
