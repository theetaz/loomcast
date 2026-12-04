import type { ResearchPostDetail } from "@loomcast/contracts";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Sparkline } from "@loomcast/ui/components/sparkline";
import { formatCount, formatOutlier } from "../posts/format";
import { capturedText, numbersAtCapture, viewsOverTime } from "./words";

/**
 * The post's numbers when it was extracted (or last listed), its outlier against the page's
 * usual, and its views over the snapshots we hold.
 */
export function NumbersCard({ detail }: { detail: ResearchPostDetail }) {
  const numbers = numbersAtCapture(detail);
  const views = viewsOverTime(detail);
  const tiles = [
    { label: "Views", value: formatCount(numbers.views) },
    { label: "Likes", value: formatCount(numbers.likes) },
    { label: "Comments", value: formatCount(numbers.comments) },
    { label: "Shares", value: formatCount(numbers.shares) },
    ...(numbers.saves !== null ? [{ label: "Saves", value: formatCount(numbers.saves) }] : []),
    { label: "Outlier", value: formatOutlier(detail.post.outlierScore) },
  ];
  const first = views[0];
  const last = views.at(-1);

  return (
    <SectionCard title="Numbers at capture" note={capturedText(detail)}>
      <div className="flex flex-col gap-3">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-2">
          {tiles.map((tile) => (
            <div key={tile.label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-muted-foreground text-small">{tile.label}</dt>
              <dd className="font-semibold text-foreground tnum">{tile.value}</dd>
            </div>
          ))}
        </dl>
        {views.length >= 2 && first !== undefined && last !== undefined ? (
          <div className="flex flex-col gap-1">
            <Sparkline values={views} tone={1} />
            <p className="text-muted-foreground text-small">
              Views over {views.length} captures: {formatCount(first)} to {formatCount(last)}
            </p>
          </div>
        ) : (
          <p className="text-muted-foreground text-small">
            {views.length === 1
              ? "One capture so far; the line starts with the next listing."
              : "No captures with views yet."}
          </p>
        )}
      </div>
    </SectionCard>
  );
}
