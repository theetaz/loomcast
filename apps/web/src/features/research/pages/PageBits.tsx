import type { ResearchPage, ResearchPageRef, ResearchPlatform } from "@loomcast/contracts";
import type { StatusTone } from "@loomcast/ui/components/StatusPill";
import { cn } from "@loomcast/ui/lib/cn";
import { useState } from "react";
import { initials } from "@/lib/format";
import { RESEARCH_PLATFORM_BG, RESEARCH_PLATFORM_LABELS, SCAN_STATUS } from "../format";

// Small pieces a page shows wherever it is listed: its avatar in the platform's colour, a
// 12-point followers line, and the chip that says what state it is in.

/**
 * The page's profile picture (our stored copy), else its initials in the platform's colour. The
 * page's name is beside it, so it is decorative.
 */
export function PageAvatar({
  page,
  className,
}: {
  page: Pick<ResearchPageRef, "handle" | "displayName" | "platform"> & {
    avatarUrl?: string | null;
  };
  className?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const url = page.avatarUrl ?? null;
  const showImage = url !== null && broken !== url;
  return (
    <span
      aria-hidden="true"
      data-slot="page-avatar"
      className={cn(
        "relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full font-medium text-channel-foreground text-xs",
        RESEARCH_PLATFORM_BG[page.platform],
        className,
      )}
    >
      {initials(page.displayName ?? page.handle.replace(/[._-]+/g, " "))}
      {showImage ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setBroken(url)}
          className="absolute inset-0 size-full bg-muted object-cover"
        />
      ) : null}
    </span>
  );
}

export const SPARK_WIDTH = 64;
export const SPARK_HEIGHT = 20;

/** The polyline of a followers trend in a `SPARK_WIDTH × SPARK_HEIGHT` box; null under 2 points. */
export function sparkPoints(values: readonly number[]): string | null {
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || 1;
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * (SPARK_WIDTH - 2) + 1;
      const y = SPARK_HEIGHT - 1 - ((value - low) / span) * (SPARK_HEIGHT - 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

/**
 * Followers at up to 12 snapshots, oldest first, as a small line of fixed size. Decorative: the
 * figure beside it says the number.
 */
export function TrendSpark({
  values,
  className,
}: {
  values: readonly number[];
  className?: string;
}) {
  const points = sparkPoints(values);
  return (
    <svg
      aria-hidden="true"
      width={SPARK_WIDTH}
      height={SPARK_HEIGHT}
      viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
      className={cn("shrink-0 overflow-visible", className)}
    >
      {points ? (
        <polyline
          points={points}
          fill="none"
          strokeWidth={1.5}
          strokeLinejoin="round"
          className="stroke-chart-1"
        />
      ) : null}
    </svg>
  );
}

export interface PageState {
  key: string;
  label: string;
  tone: StatusTone;
  /** More words, for the chip's tooltip. */
  detail: string | null;
}

/**
 * What state a page is in, in the words of 5c: a running scan, a failed listing, a page never
 * listed, a suggestion, an archived or paused page, a limited source. Null for a healthy page.
 */
export function pageState(
  page: Pick<
    ResearchPage,
    | "status"
    | "activeScan"
    | "listError"
    | "lastListedAt"
    | "listLimits"
    | "listSource"
    | "platform"
  >,
): PageState | null {
  if (page.activeScan) {
    const { status, counts } = page.activeScan;
    const label =
      status === "extracting" && counts.picked > 0
        ? `Extracting ${counts.extracted} of ${counts.picked}`
        : SCAN_STATUS[status].label;
    return { key: "scan", label, tone: SCAN_STATUS[status].tone, detail: null };
  }
  if (page.status === "archived") {
    return { key: "archived", label: "Archived", tone: "gray", detail: "Kept, never refreshed." };
  }
  if (page.status === "suggested") {
    return { key: "suggested", label: "Suggested", tone: "blue", detail: "Not tracked yet." };
  }
  if (page.listError) {
    return { key: "failed", label: "Listing failed", tone: "red", detail: page.listError.message };
  }
  if (page.lastListedAt === null && page.listSource === null) {
    return page.platform === "facebook"
      ? {
          key: "manual",
          label: "Paste links",
          tone: "amber",
          detail: "Facebook pages are not listed: paste links to their posts.",
        }
      : {
          key: "unlisted",
          label: "Not listed yet",
          tone: "gray",
          detail: "Its first listing is queued.",
        };
  }
  if (page.status === "paused")
    return { key: "paused", label: "Paused", tone: "gray", detail: null };
  if (page.listLimits.length > 0) {
    return {
      key: "limited",
      label: "Limited source",
      tone: "amber",
      detail: page.listLimits.join(" · "),
    };
  }
  return null;
}

const TONE_DOT: Record<StatusTone, string> = {
  gray: "before:bg-status-gray",
  amber: "before:bg-status-amber",
  violet: "before:bg-status-violet",
  blue: "before:bg-status-blue",
  green: "before:bg-status-green",
  red: "before:bg-status-red",
};

/** The page's state as a quiet chip with a coloured dot; its detail is the title. */
export function PageStateChip({ state, className }: { state: PageState; className?: string }) {
  return (
    <span
      data-slot="page-state"
      data-state={state.key}
      data-tone={state.tone}
      title={state.detail ?? undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-text-2 text-xs",
        "before:size-1.5 before:shrink-0 before:rounded-full before:content-['']",
        TONE_DOT[state.tone],
        className,
      )}
    >
      {state.label}
    </span>
  );
}

/** "TikTok", for a cell or a chip. */
export function platformName(platform: ResearchPlatform): string {
  return RESEARCH_PLATFORM_LABELS[platform];
}
