import { SectionCard } from "@loomcast/ui/components/section-card";
import { cn } from "@loomcast/ui/lib/cn";
import { BUSY_FADE } from "./chart-kit";
import { formatCount, formatFullCount, formatRate, plural } from "./format";
import { PLATFORM_FILL, PLATFORM_LABELS } from "./platforms";
import type { ChannelShare, InteractionShare } from "./shape";

const sharePercent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 0 });

/**
 * Each platform's views and share of the range, as hairline rows with a share bar, then the
 * range's interactions by kind. A platform that reports no views says so instead of a zero.
 */
export function ByChannel({
  shares,
  interactions,
  busy,
}: {
  shares: readonly ChannelShare[];
  interactions: readonly InteractionShare[];
  busy: boolean;
}) {
  return (
    <SectionCard
      title="By channel"
      note="views and share"
      aria-busy={busy || undefined}
      className={BUSY_FADE}
      flush
    >
      <ul className="flex flex-col">
        {shares.map((entry) => (
          <li
            key={entry.platform}
            className="flex flex-col gap-2 border-divider border-t px-(--card-pad) py-3.5"
          >
            <div className="flex items-baseline gap-2">
              <span className="inline-flex items-center gap-2 font-medium text-foreground text-sm">
                <span
                  aria-hidden="true"
                  className={cn("size-2 rounded-xs", PLATFORM_FILL[entry.platform])}
                />
                {PLATFORM_LABELS[entry.platform]}
              </span>
              <span className="ml-auto font-semibold text-foreground text-sm tnum">
                {entry.views === null ? (
                  <span className="font-normal text-muted-foreground">No view data</span>
                ) : (
                  <>
                    <span className="sr-only">{formatFullCount(entry.views)} views</span>
                    <span aria-hidden="true">{formatCount(entry.views)}</span>
                  </>
                )}
              </span>
            </div>
            {entry.share !== null ? (
              <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
                <ShareBar share={entry.share} className={PLATFORM_FILL[entry.platform]} />
              </div>
            ) : null}
            <p className="flex gap-3 text-muted-foreground text-xs tnum">
              <span>{plural(entry.posts, "post")}</span>
              {entry.share !== null ? (
                <span>{sharePercent.format(entry.share)} of views</span>
              ) : null}
              {entry.engagementRate !== null ? (
                <span className="ml-auto">{formatRate(entry.engagementRate)} engagement</span>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
      {interactions.length > 0 ? (
        <section
          aria-labelledby="interactions-title"
          className="flex flex-col gap-2.5 border-divider border-t px-(--card-pad) pt-4 pb-3"
        >
          <h3 id="interactions-title" className="text-muted-foreground text-sm">
            Interactions
          </h3>
          <dl className="flex flex-col gap-2">
            {interactions.map((entry) => (
              <div key={entry.key} className="flex items-center gap-3">
                <dt className="w-20 shrink-0 text-sm text-text-2">{entry.label}</dt>
                <dd
                  aria-hidden="true"
                  className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
                >
                  <ShareBar share={entry.share} className="bg-chart-1" />
                </dd>
                <dd className="text-right font-medium text-foreground text-sm tnum">
                  <span className="sr-only">{formatFullCount(entry.count)}</span>
                  <span aria-hidden="true">{formatCount(entry.count)}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
    </SectionCard>
  );
}

/**
 * A bar filled to `share` (0–1). The width is data, so it is set from the value; every visual
 * value (colour, height, radius) comes from the theme classes.
 */
export function ShareBar({ share, className }: { share: number; className?: string }) {
  return (
    <div
      className={cn("h-full rounded-full", className)}
      style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }}
    />
  );
}
