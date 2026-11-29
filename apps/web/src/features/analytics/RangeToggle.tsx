import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";

/** The period a page covers, as a segmented control. Choosing the current item keeps it. */
export function RangeToggle<Range extends string>({
  value,
  ranges,
  onChange,
}: {
  value: Range;
  ranges: Readonly<Record<Range, { short: string; label: string }>>;
  onChange: (range: Range) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label="Period"
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next as Range);
      }}
    >
      {(Object.keys(ranges) as Range[]).map((key) => (
        <ToggleGroupItem key={key} value={key} aria-label={ranges[key].label} className="px-3">
          {ranges[key].short}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
