import type {
  ResearchIdea,
  ResearchIdeaPostEvidence,
  ResearchIdeaThreadEvidence,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { cn } from "@loomcast/ui/lib/cn";
import {
  BookmarkCheckIcon,
  BookmarkIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  EyeOffIcon,
  MessageSquareIcon,
  Undo2Icon,
} from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api";
import {
  formatCount,
  formatOutlier,
  RESEARCH_PLATFORM_BG,
  RESEARCH_PLATFORM_LABELS,
} from "../format";
import { researchPostPath } from "../links";
import { HrefLink } from "../shell/HrefLink";
import { useUpdateIdea } from "./queries";
import { StartFromIdeaButton } from "./StartFromIdea";
import {
  IDEA_STATUS,
  IDEA_TYPE_CLASS,
  IDEA_TYPE_HELP,
  IDEA_TYPE_LABELS,
  ideaNumbers,
  trendLine,
} from "./words";

const postsOf = (idea: ResearchIdea) =>
  idea.evidence.filter((item): item is ResearchIdeaPostEvidence => item.kind === "post");
const threadsOf = (idea: ResearchIdea) =>
  idea.evidence.filter((item): item is ResearchIdeaThreadEvidence => item.kind === "thread");

/** "Proven", "Trending" or "Proven + trending", with its dot colour. */
export function IdeaTypeBadge({
  type,
  className,
}: {
  type: ResearchIdea["type"];
  className?: string;
}) {
  return (
    <span
      title={IDEA_TYPE_HELP[type]}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 font-medium text-xs",
        "before:size-1.5 before:rounded-full before:content-['']",
        IDEA_TYPE_CLASS[type],
        className,
      )}
    >
      {IDEA_TYPE_LABELS[type]}
    </span>
  );
}

/** The 0 to 100 score with a thin bar under it. */
export function ScoreMeter({ score, className }: { score: number; className?: string }) {
  const value = Math.round(score);
  return (
    <div className={cn("flex w-14 shrink-0 flex-col items-end gap-1", className)}>
      <span className="font-semibold text-foreground text-xl tabular-nums leading-none">
        {value}
        <span className="sr-only"> out of 100</span>
      </span>
      <span aria-hidden="true" className="h-1 w-full overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full bg-primary" style={{ width: `${value}%` }} />
      </span>
    </div>
  );
}

/** A post of the evidence: its cover (or a coloured tile), the outlier and the page. */
function PostThumb({
  post,
  workspaceSlug,
  size,
}: {
  post: ResearchIdeaPostEvidence;
  workspaceSlug: string;
  size: "sm" | "md";
}) {
  return (
    <li className={cn("flex shrink-0 flex-col gap-1", size === "md" ? "w-24" : "w-[4.5rem]")}>
      <HrefLink
        href={researchPostPath(workspaceSlug, post.postId)}
        aria-label={`@${post.handle} on ${RESEARCH_PLATFORM_LABELS[post.platform]}: ${formatCount(post.views)} views, ${formatOutlier(post.outlier)} its median`}
        className="group relative block aspect-[4/5] overflow-hidden rounded-lg bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {post.coverUrl ? (
          <img
            src={post.coverUrl}
            alt=""
            loading="lazy"
            className="size-full object-cover transition-transform group-hover:scale-[1.03]"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-full items-end bg-gradient-to-br from-muted to-secondary p-1.5"
          >
            <span className="line-clamp-4 text-[10px] text-text-2 leading-tight">
              {post.caption ?? `@${post.handle}`}
            </span>
          </span>
        )}
        <span
          aria-hidden="true"
          className={cn(
            "absolute top-1 left-1 size-2 rounded-full ring-2 ring-card",
            RESEARCH_PLATFORM_BG[post.platform],
          )}
        />
        <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 font-medium text-[10px] text-white tabular-nums">
          {formatOutlier(post.outlier)}
        </span>
      </HrefLink>
      <span className="truncate text-[11px] text-muted-foreground">@{post.handle}</span>
    </li>
  );
}

function ThreadRow({ thread }: { thread: ResearchIdeaThreadEvidence }) {
  return (
    <li className="flex min-w-0 items-baseline gap-2 text-sm">
      <span className="shrink-0 rounded bg-status-amber/16 px-1.5 font-medium text-foreground text-xs">
        {thread.community}
      </span>
      <a
        href={thread.url}
        target="_blank"
        rel="noreferrer noopener"
        className="min-w-0 flex-1 truncate text-text-2 hover:text-foreground hover:underline"
      >
        {thread.title}
      </a>
      <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
        {formatCount(thread.score)} ↑ · {formatCount(Math.round(thread.perHour))}/h
      </span>
    </li>
  );
}

/** "Why 84": each reason with its points as a bar of the 100. */
function Reasons({ idea }: { idea: ResearchIdea }) {
  return (
    <ul aria-label={`Why ${Math.round(idea.score)}`} className="flex flex-col gap-1.5">
      {idea.reasons.map((reason) => (
        <li
          key={reason.label}
          className="grid grid-cols-[minmax(0,1fr)_5rem_2.5rem] items-center gap-2 text-sm"
        >
          <span className="truncate text-text-2">{reason.label}</span>
          <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-primary/70"
              style={{ width: `${Math.min(100, reason.points * 2.5)}%` }}
            />
          </span>
          <span className="text-right text-muted-foreground text-xs tabular-nums">
            +{reason.points}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * One idea: rank, kind and score; the title and angle; the numbers; the evidence (post covers
 * with their outlier, then threads); "Why" and every piece of evidence behind a disclosure; and
 * the actions. `featured` lays the top idea out wide, its evidence beside the words from `lg`.
 */
export function IdeaCard({
  idea,
  workspaceSlug,
  featured = false,
  className,
}: {
  idea: ResearchIdea;
  workspaceSlug: string;
  featured?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const update = useUpdateIdea();
  const posts = postsOf(idea);
  const threads = threadsOf(idea);
  const shownPosts = posts.slice(0, featured ? 8 : 5);
  const platforms = [...new Set(posts.map((post) => post.platform))];
  const dismissed = idea.status === "dismissed";
  const setStatus = (status: "new" | "shortlisted" | "dismissed", done: string) =>
    update.mutate(
      { idea, status },
      {
        onSuccess: () => toast.success(done),
        onError: (error) => toast.error(errorMessage(error, "Couldn't change the idea.")),
      },
    );

  const evidence = (
    <div className="flex min-w-0 flex-col gap-2.5">
      {shownPosts.length > 0 ? (
        <ul aria-label="Posts that broke out" className="flex flex-wrap gap-2">
          {shownPosts.map((post) => (
            <PostThumb
              key={post.postId}
              post={post}
              workspaceSlug={workspaceSlug}
              size={featured ? "md" : "sm"}
            />
          ))}
          {posts.length > shownPosts.length ? (
            <li className="flex shrink-0 items-center px-1 text-muted-foreground text-xs">
              +{posts.length - shownPosts.length}
            </li>
          ) : null}
        </ul>
      ) : null}
      {threads.length > 0 ? (
        <ul aria-label="Threads" className="flex flex-col gap-1.5">
          {threads.slice(0, featured ? 3 : 2).map((thread) => (
            <ThreadRow key={thread.id} thread={thread} />
          ))}
        </ul>
      ) : null}
    </div>
  );

  return (
    <article
      data-idea-id={idea.id}
      data-type={idea.type}
      aria-labelledby={`${detailsId}-title`}
      className={cn(
        "flex h-full min-w-0 flex-col gap-3 rounded-xl bg-card p-(--card-pad) text-card-foreground shadow-card",
        dismissed && "opacity-60",
        className,
      )}
    >
      <div
        className={cn(
          "flex min-w-0 gap-(--grid-gap)",
          featured ? "flex-col lg:flex-row" : "flex-col",
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          <div className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-muted-foreground text-sm tabular-nums">
                #{idea.rank}
              </span>
              <IdeaTypeBadge type={idea.type} />
              {idea.status !== "new" ? (
                <span className="inline-flex items-center gap-1.5 text-text-2 text-xs">
                  <StatusDot tone={IDEA_STATUS[idea.status].tone} />
                  {IDEA_STATUS[idea.status].label}
                </span>
              ) : null}
              <span className="text-muted-foreground text-xs">{trendLine(idea)}</span>
            </div>
            <ScoreMeter score={idea.score} />
          </div>
          <h3
            id={`${detailsId}-title`}
            className={cn(
              "text-pretty font-semibold text-foreground",
              featured ? "text-xl" : "text-base",
            )}
          >
            {idea.title}
          </h3>
          <p className="text-pretty text-sm text-text-2">{idea.angle}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs tabular-nums">
            {platforms.length > 0 ? (
              <span className="flex items-center gap-1.5">
                {platforms.map((platform) => (
                  <span key={platform} className="flex items-center gap-1">
                    <span
                      aria-hidden="true"
                      className={cn("size-2 rounded-full", RESEARCH_PLATFORM_BG[platform])}
                    />
                    {RESEARCH_PLATFORM_LABELS[platform]}
                  </span>
                ))}
              </span>
            ) : null}
            {ideaNumbers(idea).map((part) => (
              <span key={part}>{part}</span>
            ))}
            {idea.nicheTerms.length > 0 ? (
              <span className="text-text-2">niche: {idea.nicheTerms.slice(0, 3).join(", ")}</span>
            ) : null}
          </div>
        </div>
        <div className={cn("min-w-0", featured && "lg:w-[26rem] lg:shrink-0")}>{evidence}</div>
      </div>

      {open ? (
        <div id={detailsId} className="grid gap-4 border-divider border-t pt-3 md:grid-cols-2">
          <section className="flex min-w-0 flex-col gap-2">
            <h4 className="text-muted-foreground text-xs">Why {Math.round(idea.score)}</h4>
            <Reasons idea={idea} />
          </section>
          <section className="flex min-w-0 flex-col gap-2">
            <h4 className="text-muted-foreground text-xs">All evidence</h4>
            <ul className="flex flex-col gap-1.5 text-sm">
              {posts.map((post) => (
                <li key={post.postId} className="flex min-w-0 items-baseline gap-2">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      RESEARCH_PLATFORM_BG[post.platform],
                    )}
                  />
                  <HrefLink
                    href={researchPostPath(workspaceSlug, post.postId)}
                    className="min-w-0 flex-1 truncate text-text-2 hover:text-foreground hover:underline"
                  >
                    @{post.handle}: {post.caption ?? "post"}
                  </HrefLink>
                  <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                    {formatCount(post.views)} · {formatOutlier(post.outlier)}
                  </span>
                  {post.url ? (
                    <a
                      href={post.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      aria-label={`Open @${post.handle}'s post on ${RESEARCH_PLATFORM_LABELS[post.platform]}`}
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                    >
                      <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
                    </a>
                  ) : null}
                </li>
              ))}
              {threads.map((thread) => (
                <li key={thread.id} className="flex min-w-0 items-baseline gap-2">
                  <MessageSquareIcon
                    aria-hidden="true"
                    className="size-3 shrink-0 text-status-amber"
                  />
                  <a
                    href={thread.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="min-w-0 flex-1 truncate text-text-2 hover:text-foreground hover:underline"
                  >
                    {thread.community}: {thread.title}
                  </a>
                  <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                    {formatCount(thread.score)} ↑ · {formatCount(thread.comments)} comments
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
        <StartFromIdeaButton idea={idea} workspaceSlug={workspaceSlug} />
        {idea.status === "made" ? null : idea.status === "shortlisted" ? (
          <Button
            size="sm"
            variant="outline"
            disabled={update.isPending}
            onClick={() => setStatus("new", "Removed from the shortlist")}
          >
            <BookmarkCheckIcon aria-hidden="true" />
            Shortlisted
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={update.isPending || dismissed}
            onClick={() => setStatus("shortlisted", "Shortlisted")}
          >
            <BookmarkIcon aria-hidden="true" />
            Shortlist
          </Button>
        )}
        {idea.status === "made" ? null : dismissed ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={update.isPending}
            onClick={() => setStatus("new", "Idea restored")}
          >
            <Undo2Icon aria-hidden="true" />
            Restore
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            disabled={update.isPending}
            onClick={() => setStatus("dismissed", "Dismissed: it won't come back for 30 days")}
          >
            <EyeOffIcon aria-hidden="true" />
            Dismiss
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Hide" : `Why ${Math.round(idea.score)}`}
          <ChevronDownIcon
            aria-hidden="true"
            className={cn("transition-transform", open && "rotate-180")}
          />
        </Button>
      </div>
    </article>
  );
}
