import type { StoredPostIntel } from "@loomcast/contracts";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { cn } from "@loomcast/ui/lib/cn";
import { formatLength } from "../posts/format";
import { FactList } from "./Breakdown";
import {
  captionsText,
  ctaText,
  hashText,
  madeWithText,
  musicText,
  pacingText,
  paletteText,
  sfxText,
  styleGroups,
  textStyleText,
  voiceText,
} from "./words";

/**
 * What the post is made of: pacing, voice, music, effects, on-screen text and captions, how it
 * was produced, aspect and length, the call to action, and the extraction's own summary.
 */
export function MadeOfCard({ intel }: { intel: StoredPostIntel }) {
  const rows = [
    { term: "Pacing", value: pacingText(intel.pacing) },
    { term: "Voice", value: voiceText(intel.voice) },
    { term: "Music", value: musicText(intel.music) },
    { term: "Effects", value: sfxText(intel.sfx) },
    { term: "Text", value: textStyleText(intel.textStyle) },
    { term: "Captions", value: captionsText(intel.captions) },
    { term: "Made with", value: madeWithText(intel.madeWith) },
    {
      term: "Shape",
      value: [intel.aspect, formatLength(intel.durationS)].filter(Boolean).join(" · "),
    },
    { term: "CTA", value: ctaText(intel.cta) },
  ];
  return (
    <SectionCard title="Made of">
      <div className="flex flex-col gap-4">
        <FactList label="Made of" rows={rows} />
        {intel.summary ? (
          <p className="border-divider border-t pt-3 text-sm">{intel.summary}</p>
        ) : null}
        {intel.takeaways.length > 0 ? (
          <ul aria-label="Takeaways" className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {intel.takeaways.map((takeaway) => (
              <li key={takeaway}>{takeaway}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </SectionCard>
  );
}

/**
 * The post's signature: its palette with each colour's share, the hook frame's pHash and the
 * five groups of the style vector as small bars, the numbers similarity is measured on.
 */
export function SignatureCard({
  intel,
  className,
}: {
  intel: StoredPostIntel;
  className?: string;
}) {
  const groups = styleGroups(intel.styleVec);
  return (
    <SectionCard
      title="Signature"
      note={
        intel.hookPhash ? (
          <span className="font-mono text-xs">pHash {hashText(intel.hookPhash)}</span>
        ) : undefined
      }
      className={className}
    >
      <div className="flex flex-col gap-4">
        {intel.palette.length > 0 ? (
          <div className="flex flex-col gap-2">
            <div
              role="img"
              aria-label={`Palette: ${paletteText(intel.palette)}`}
              className="flex h-4 w-full gap-0.5 overflow-hidden rounded-sm"
            >
              {intel.palette.map((color) => (
                <span
                  key={color.hex}
                  data-hex={color.hex}
                  className="h-full min-w-0.5"
                  style={{ flexGrow: color.share, flexBasis: 0, backgroundColor: color.hex }}
                />
              ))}
            </div>
            <ul
              aria-hidden="true"
              className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground text-small"
            >
              {intel.palette.map((color) => (
                <li key={color.hex} className="flex items-center gap-1.5">
                  <span
                    className="size-2.5 rounded-[2px] ring-1 ring-border"
                    style={{ backgroundColor: color.hex }}
                  />
                  <span className="font-mono">{color.hex}</span>
                  <span className="tnum">{Math.round(color.share * 100)}%</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {groups ? (
          <ul aria-label="Style vector" className="flex flex-col gap-2">
            {groups.map((group) => (
              <li key={group.key} className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-end gap-2">
                <span className="text-muted-foreground text-small">{group.label}</span>
                <span
                  role="img"
                  aria-label={`${group.label}: ${group.values.length} values, mean ${group.mean.toFixed(2)}`}
                  data-group={group.key}
                  className="flex h-5 items-end gap-px"
                >
                  {group.values.map((value, index) => (
                    <span
                      key={index}
                      className={cn("min-h-px flex-1 rounded-[1px] bg-chart-1")}
                      style={{ height: `${Math.round(value * 100)}%` }}
                    />
                  ))}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            No style vector: this extraction kept no frames to measure it on.
          </p>
        )}
        <p className="text-muted-foreground text-small">
          48 numbers in five groups, measured by cm signature without a model. Posts are compared on
          them.
        </p>
      </div>
    </SectionCard>
  );
}
