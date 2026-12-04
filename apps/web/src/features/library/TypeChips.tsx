import type { ContentCounts, PostFormat } from "@loomcast/contracts";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { FORMAT_ICONS } from "@/features/post-formats/FormatBadge";
import { parseFormats } from "./search";

/** What each type chip says: the post format in the plural, as the Library lists them. */
export const TYPE_CHIP_LABELS: Record<PostFormat, string> = {
  reel: "Reels",
  video: "Videos",
  carousel: "Carousels",
  image: "Photos",
  story: "Stories",
  text: "Text",
};

/** The chips' order: moving pictures first, then photos, stories and text. */
const CHIP_ORDER: readonly PostFormat[] = ["reel", "video", "carousel", "image", "story", "text"];

const ALL = "all";
const countFormat = new Intl.NumberFormat();

/** The counts the chips show: every item, and items per post format when the server sends them. */
export interface TypeCounts {
  total: number;
  /** Null when the server does not count per format (yet). */
  byFormat: Partial<Record<PostFormat, number>> | null;
}

/**
 * The chip counts of a `content.counts` answer. `byFormat` is read when the answer carries it,
 * so the chips count as soon as the server does.
 */
export function typeCounts(counts: ContentCounts | undefined): TypeCounts | undefined {
  if (!counts) return undefined;
  const byFormat = (counts as ContentCounts & { byFormat?: Partial<Record<PostFormat, number>> })
    .byFormat;
  return { total: counts.total, byFormat: byFormat ?? null };
}

/**
 * The value of the chips' group after a press: pressing All, or leaving nothing pressed, clears
 * the types; otherwise the pressed formats in `POST_FORMATS` order.
 */
export function nextFormats(previous: readonly PostFormat[], pressed: readonly string[]) {
  const allWasOn = previous.length === 0;
  if (pressed.includes(ALL) && !allWasOn) return [];
  return parseFormats(pressed.filter((value) => value !== ALL).join(","));
}

export interface TypeChipsProps {
  value: readonly PostFormat[];
  onChange: (next: PostFormat[]) => void;
  /** Undefined while the counts load: each chip keeps a slot for its number. */
  counts: TypeCounts | undefined;
}

/**
 * The Library's post types as a row of toggles above its filters: All, then one per format with
 * its count. A type with nothing in it keeps its chip, dimmed, so the row never changes width.
 * On phones the row scrolls sideways.
 */
export function TypeChips({ value, onChange, counts }: TypeChipsProps) {
  const pressed = value.length === 0 ? [ALL] : [...value];
  const chips: { value: string; label: string; count: number | null | undefined }[] = [
    { value: ALL, label: "All", count: counts?.total },
    ...CHIP_ORDER.map((format) => ({
      value: format,
      label: TYPE_CHIP_LABELS[format],
      count:
        counts === undefined
          ? undefined
          : (counts.byFormat?.[format] ?? (counts.byFormat ? 0 : null)),
    })),
  ];

  return (
    <ScrollArea orientation="horizontal" className="-mx-1 max-w-full shrink-0 px-1">
      <ToggleGroup
        type="multiple"
        aria-label="Type"
        value={pressed}
        onValueChange={(next) => onChange(nextFormats(value, next))}
        className="w-max"
      >
        {chips.map((chip) => {
          const Icon = chip.value === ALL ? null : FORMAT_ICONS[chip.value as PostFormat];
          const empty = chip.count === 0;
          return (
            <ToggleGroupItem
              key={chip.value}
              value={chip.value}
              data-type-chip={chip.value}
              data-empty={empty || undefined}
              aria-label={
                typeof chip.count === "number" ? `${chip.label}, ${chip.count}` : chip.label
              }
              className={cn(
                "flex-none gap-1.5 px-2.5",
                empty && "text-muted-foreground opacity-60",
              )}
            >
              {Icon ? <Icon aria-hidden="true" className="size-3.5" /> : null}
              <span>{chip.label}</span>
              {typeof chip.count === "number" ? (
                <span data-count="" className="text-muted-foreground text-xs tabular-nums">
                  {countFormat.format(chip.count)}
                </span>
              ) : chip.count === undefined ? (
                // Holds the number's place while it loads, so the row does not shift.
                <span data-count-pending="" aria-hidden="true" className="invisible text-xs">
                  0
                </span>
              ) : null}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    </ScrollArea>
  );
}
