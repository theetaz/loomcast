import { keepPreviousData, queryOptions, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { OVERVIEW_RANGES, rangeOfDays } from "@/features/analytics/range";
import { api } from "@/lib/api";
import { useLiveEvent, useLiveReconnect } from "@/lib/live";
import { queryKeys } from "@/lib/query-keys";

/** The periods the portfolio offers. */
export const PORTFOLIO_RANGES = {
  "7d": OVERVIEW_RANGES["7d"],
  "30d": OVERVIEW_RANGES["30d"],
  "90d": OVERVIEW_RANGES["90d"],
} as const;
export type PortfolioRange = keyof typeof PORTFOLIO_RANGES;
export const DEFAULT_PORTFOLIO_RANGE: PortfolioRange = "30d";

/**
 * Every workspace side by side for `range`. The sidebar reads the default range for its health
 * dots, so it shares this cache with the page. A new range keeps the old figures on screen until
 * the new ones arrive; the figures refresh every minute while the page is open.
 */
export function portfolioQueryOptions(range: PortfolioRange = DEFAULT_PORTFOLIO_RANGE) {
  const query = rangeOfDays(PORTFOLIO_RANGES[range].days);
  return queryOptions({
    queryKey: queryKeys.portfolio.range(query),
    queryFn: ({ signal }) => api.request("portfolio.get", { query, signal }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

/**
 * Refetches the portfolio when anything it counts changes: posts, items, channels, production
 * progress, captures or workspaces. Bursts of events (a publisher run, a bulk schedule) settle
 * into one refetch.
 */
export function usePortfolioLive() {
  const queryClient = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const refresh = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => void queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.all }),
      1_000,
    );
  };
  useEffect(() => () => clearTimeout(timer.current));
  useLiveEvent("post.updated", refresh);
  useLiveEvent("post.metrics.updated", refresh);
  useLiveEvent("content.item.created", refresh);
  useLiveEvent("content.item.updated", refresh);
  useLiveEvent("content.progress.updated", refresh);
  useLiveEvent("channel.updated", refresh);
  useLiveEvent("workspace.created", refresh);
  useLiveEvent("workspace.updated", refresh);
  useLiveReconnect(refresh);
}
