import {
  RESEARCH_LENGTH_BUCKETS,
  type ResearchLengthBucket,
  type ResearchPageDetail,
  type ResearchShareRow,
} from "@loomcast/contracts";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { formatOutlier, formatShare } from "../format";
import { formatKeyLabel, LENGTH_BUCKET_LABELS } from "./post-words";

/** "Formats" and "Length" side by side: they stack under `md` and end level from it. */
export const SHARES_PAIR = "grid items-stretch gap-(--grid-gap) md:grid-cols-2";

/**
 * "Formats and length" (spec 5d): two small bar lists of equal height, the share of the page's
 * posts of the last 90 days and their median outlier, per format and per length bucket.
 */
export function ShareCards({ detail }: { detail: ResearchPageDetail }) {
  const lengths = [...detail.lengths].sort(
    (a, b) =>
      RESEARCH_LENGTH_BUCKETS.indexOf(a.key as ResearchLengthBucket) -
      RESEARCH_LENGTH_BUCKETS.indexOf(b.key as ResearchLengthBucket),
  );
  return (
    <div className={SHARES_PAIR} data-slot="profile-shares">
      <ShareList title="Formats" rows={detail.formats} label={formatKeyLabel} />
      <ShareList
        title="Length"
        rows={lengths}
        label={(key) => LENGTH_BUCKET_LABELS[key as ResearchLengthBucket] ?? key}
      />
    </div>
  );
}

function ShareList({
  title,
  rows,
  label,
}: {
  title: string;
  rows: readonly ResearchShareRow[];
  label: (key: string) => string;
}) {
  return (
    <SectionCard title={title} note="share · median outlier" className="h-full">
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No posts in the last 90 days.</p>
      ) : (
        <ul aria-label={title} className="grid content-start gap-3">
          {rows.map((row) => (
            <li key={row.key} className="grid gap-1">
              <div className="flex items-baseline gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate text-foreground">{label(row.key)}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {formatShare(row.share)} · {formatOutlier(row.medianOutlier)}
                </span>
              </div>
              <span
                aria-hidden="true"
                className="block h-1.5 overflow-hidden rounded-full bg-muted"
              >
                <span
                  className="block h-full rounded-full bg-chart-1"
                  style={{ width: `${Math.round(row.share * 100)}%` }}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
