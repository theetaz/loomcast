import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";
import {
  formatCount,
  formatPerWeek,
  pageName,
  RESEARCH_PLATFORM_BG,
  RESEARCH_PLATFORM_LABELS,
} from "@/features/research/format";
import { cachePage, researchPageQueryOptions } from "@/features/research/queries";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";
import { useLiveEvent } from "@/lib/live";
import { chatCard, chatCardLink } from "./cardStyles";

/**
 * A research page in the chat thread: its name, platform, followers, median views and posts a
 * week (or "No numbers yet" before its first listing), kept live by `research.page.updated`,
 * with a link to the page's profile.
 */
export function PageCard({ pageId }: { pageId: string }) {
  const queryClient = useQueryClient();
  const workspace = useOptionalWorkspaceParam();
  const query = useQuery(researchPageQueryOptions(pageId));
  useLiveEvent("research.page.updated", ({ payload }) => {
    if (payload.page.id === pageId) cachePage(queryClient, payload.page);
  });

  if (query.isError) {
    return (
      <p className="rounded-lg bg-card px-3 py-2 text-small text-muted-foreground ring-1 ring-border">
        A research page that can no longer be read.
      </p>
    );
  }

  const page = query.data?.page;
  const numbers = page
    ? [
        { label: "followers", value: page.followers, text: formatCount(page.followers) },
        { label: "median views", value: page.medianViews, text: formatCount(page.medianViews) },
        {
          label: "posts a week",
          value: page.postsPerWeek,
          text: formatPerWeek(page.postsPerWeek),
        },
      ].filter((number) => number.value !== null)
    : [];
  return (
    <section aria-label="Research page" data-slot="research-page-card" className={chatCard}>
      {page ? (
        <span
          aria-hidden="true"
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-full font-medium text-background text-small uppercase",
            RESEARCH_PLATFORM_BG[page.platform],
          )}
        >
          {(page.displayName ?? page.handle).slice(0, 1)}
        </span>
      ) : (
        <Skeleton aria-hidden="true" className="size-10 shrink-0 rounded-full" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {page ? (
          <>
            <p className="truncate font-medium text-body text-foreground">
              {page.displayName ?? pageName(page)}
            </p>
            <p className="truncate text-small text-muted-foreground">
              {pageName(page)} · {RESEARCH_PLATFORM_LABELS[page.platform]}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p className="flex flex-wrap gap-x-3 text-small text-text-2">
                {numbers.length > 0 ? (
                  numbers.map((number) => (
                    <span key={number.label} className="tnum">
                      {number.text} {number.label}
                    </span>
                  ))
                ) : (
                  <span>No numbers yet</span>
                )}
              </p>
              {workspace ? (
                <Link
                  to="/w/$workspace/research/pages/$accountId"
                  params={{ workspace, accountId: pageId }}
                  className={chatCardLink}
                >
                  Open page
                  <ArrowUpRightIcon aria-hidden="true" className="size-3.5" />
                </Link>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <Skeleton aria-hidden="true" className="h-5 w-2/3" />
            <Skeleton aria-hidden="true" className="h-4 w-1/2" />
            <Skeleton aria-hidden="true" className="h-5 w-1/3" />
          </>
        )}
      </div>
    </section>
  );
}
