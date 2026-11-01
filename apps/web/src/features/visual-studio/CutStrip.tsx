import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import { type Cut, FINISHED_EDIT_CUTS, SCENE_TYPES, type SceneNumber } from "./scenes";

const TONE_CLASS = {
  aroll: "bg-transparent text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]",
  dark: "bg-[#141414] text-[#f4f2ec]",
  paper: "bg-[#dcd8cf] text-[#141414]",
  blue: "bg-[#4a52d1] text-white",
  photo: "bg-[#6b5537] text-[#f4f2ec]",
} as const;

function toneOf(type: SceneNumber | null): keyof typeof TONE_CLASS {
  if (type === null) return "aroll";
  return SCENE_TYPES.find((scene) => scene.number === type)?.tone ?? "dark";
}

function nameOf(type: SceneNumber | null): string {
  if (type === null) return "Speaker with captions";
  return SCENE_TYPES.find((scene) => scene.number === type)?.title ?? `Type ${type}`;
}

function describe(cut: Cut): string {
  return `${cut.start.toFixed(1)}–${cut.end.toFixed(1)} s, ${nameOf(cut.type)}: ${cut.line}`;
}

/**
 * The finished edit as one bar: every scene in proportion to its length, coloured by its
 * background, numbered by its scene type. A-roll beats are the outlined stripes.
 */
export function CutStrip({ className }: { className?: string }) {
  const total = FINISHED_EDIT_CUTS.at(-1)?.end ?? 1;
  return (
    <figure className={cn("flex flex-col gap-2", className)}>
      <ol aria-label="Scenes of the finished edit" className="flex h-11 w-full gap-px">
        {FINISHED_EDIT_CUTS.map((cut) => {
          const scene = SCENE_TYPES.find((entry) => entry.number === cut.type);
          const body = (
            <span className="font-medium text-[11px] tabular-nums">{cut.type ?? ""}</span>
          );
          const cell = cn(
            "flex h-full items-center justify-center rounded-[3px] outline-none transition-[filter] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring",
            TONE_CLASS[toneOf(cut.type)],
          );
          return (
            <li
              key={cut.start}
              title={describe(cut)}
              style={{ flexGrow: cut.end - cut.start, flexBasis: 0 }}
              className="min-w-0"
            >
              {scene ? (
                <Link
                  to="/visual-studio/$slug"
                  params={{ slug: scene.slug }}
                  aria-label={describe(cut)}
                  className={cell}
                >
                  {body}
                </Link>
              ) : (
                <span className={cell}>
                  <span className="sr-only">{describe(cut)}</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <figcaption className="flex justify-between text-muted-foreground text-small tabular-nums">
        <span>0 s</span>
        <span>
          {FINISHED_EDIT_CUTS.length} scenes · outlined stripes are the speaker on camera · numbers
          are scene types
        </span>
        <span>{total.toFixed(1)} s</span>
      </figcaption>
    </figure>
  );
}
