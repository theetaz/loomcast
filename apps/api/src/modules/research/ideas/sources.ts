import type { ResearchIdeaSourceReport } from "@loomcast/contracts";
import type { IdeaThread } from "./rank";

// Public sources of what people talk about now, read without accounts or paid tools: Reddit's
// public JSON listings and the official Hacker News search API (Algolia). Requests carry a plain,
// non-personal User-Agent, run one at a time with a pause between them, and stop at the first
// rate limit. Titles are third-party text.

/** Sent with every request: names the software, never a person. */
export const IDEAS_USER_AGENT = "Loomcast/1.0 (research ideas; self-hosted)";
/** The least time between two requests to one source. */
export const REQUEST_SPACING_MS = 2_000;
const REQUEST_TIMEOUT_MS = 15_000;
/** Subreddits read per request (`r/a+b+c`). */
export const SUBREDDITS_PER_REQUEST = 10;
const REDDIT_LIMIT = 100;
const HN_HITS = 100;
const HN_WINDOW_S = 48 * 60 * 60;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SourceDeps {
  fetch: FetchLike;
  now: () => Date;
  /** Waits `ms`; tests pass one that returns at once. */
  wait: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

export interface SourceResult {
  threads: IdeaThread[];
  report: ResearchIdeaSourceReport;
}

export function waitFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

class SourceError extends Error {}

async function getJson(deps: SourceDeps, url: string, token: string | null = null) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = deps.signal === undefined ? timeout : AbortSignal.any([deps.signal, timeout]);
  const response = await deps.fetch(url, {
    headers: {
      "user-agent": IDEAS_USER_AGENT,
      accept: "application/json",
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    redirect: "manual",
    signal,
  });
  if (response.status === 429) throw new SourceError("rate limited");
  if (!response.ok) throw new SourceError(`answered ${response.status}`);
  return (await response.json()) as unknown;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const num = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

/** Reddit's `t3` children of a listing, as threads; stickied, NSFW and removed posts are skipped. */
export function redditThreads(body: unknown): IdeaThread[] {
  const children = (body as { data?: { children?: unknown[] } })?.data?.children;
  if (!Array.isArray(children)) return [];
  const threads: IdeaThread[] = [];
  for (const child of children) {
    const data = (child as { kind?: string; data?: Record<string, unknown> }).data;
    if ((child as { kind?: string }).kind !== "t3" || data === undefined) continue;
    if (data.stickied === true || data.over_18 === true || data.removed_by_category) continue;
    const id = text(data.name) || `t3_${text(data.id)}`;
    const title = text(data.title).trim();
    const permalink = text(data.permalink);
    const created = typeof data.created_utc === "number" ? data.created_utc : null;
    if (title === "" || permalink === "" || created === null) continue;
    threads.push({
      id: `reddit:${id}`,
      source: "reddit",
      community: `r/${text(data.subreddit) || "unknown"}`,
      title,
      url: `https://www.reddit.com${permalink.startsWith("/") ? permalink : `/${permalink}`}`,
      score: num(data.score),
      comments: num(data.num_comments),
      postedAt: new Date(created * 1000),
    });
  }
  return threads;
}

/** Hacker News search hits as threads, linked to their discussion page. */
export function hackerNewsThreads(body: unknown): IdeaThread[] {
  const hits = (body as { hits?: unknown[] })?.hits;
  if (!Array.isArray(hits)) return [];
  const threads: IdeaThread[] = [];
  for (const hit of hits) {
    const data = hit as Record<string, unknown>;
    const id = text(data.objectID);
    const title = text(data.title).trim();
    const created = typeof data.created_at_i === "number" ? data.created_at_i : null;
    if (id === "" || title === "" || created === null) continue;
    threads.push({
      id: `hackernews:${id}`,
      source: "hackernews",
      community: "Hacker News",
      title,
      url: `https://news.ycombinator.com/item?id=${encodeURIComponent(id)}`,
      score: num(data.points),
      comments: num(data.num_comments),
      postedAt: new Date(created * 1000),
    });
  }
  return threads;
}

function failure(error: unknown): string {
  if (error instanceof SourceError) return error.message;
  if (error instanceof Error && error.name === "TimeoutError") return "timed out";
  return "could not be reached";
}

/** A free Reddit app read with app-only OAuth. */
export interface RedditCredentials {
  clientId: string;
  clientSecret: string;
}

/** An app-only access token (`client_credentials`); throws when Reddit refused the app. */
async function redditToken(deps: SourceDeps, app: RedditCredentials): Promise<string> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = deps.signal === undefined ? timeout : AbortSignal.any([deps.signal, timeout]);
  const basic = Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64");
  const response = await deps.fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: {
      "user-agent": IDEAS_USER_AGENT,
      authorization: `Basic ${basic}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    signal,
  });
  if (!response.ok) throw new SourceError(`refused the Reddit app (${response.status})`);
  const body = (await response.json()) as { access_token?: unknown };
  if (typeof body.access_token !== "string") throw new SourceError("gave no access token");
  return body.access_token;
}

/**
 * Today's top posts of the subreddits, ten subreddits a request (`r/a+b/top?t=day`). With a Reddit
 * app it reads `oauth.reddit.com` with an app-only token; without one it tries the public JSON,
 * which Reddit refuses from many networks. A refusal, rate limit or failure stops Reddit for this
 * run and keeps what was read.
 */
export async function readReddit(
  deps: SourceDeps,
  subreddits: readonly string[],
  app: RedditCredentials | null = null,
): Promise<SourceResult> {
  const threads: IdeaThread[] = [];
  let error: string | null = null;
  let token: string | null = null;
  if (app !== null) {
    try {
      token = await redditToken(deps, app);
    } catch (caught) {
      if (deps.signal?.aborted) throw caught;
      return {
        threads: [],
        report: { ok: false, read: 0, kept: 0, error: `Reddit ${failure(caught)}` },
      };
    }
  }
  for (let start = 0; start < subreddits.length; start += SUBREDDITS_PER_REQUEST) {
    if (start > 0) await deps.wait(REQUEST_SPACING_MS, deps.signal);
    const names = subreddits.slice(start, start + SUBREDDITS_PER_REQUEST).join("+");
    const query = `t=day&limit=${REDDIT_LIMIT}&raw_json=1`;
    const url =
      token === null
        ? `https://www.reddit.com/r/${names}/top.json?${query}`
        : `https://oauth.reddit.com/r/${names}/top?${query}`;
    try {
      threads.push(...redditThreads(await getJson(deps, url, token)));
    } catch (caught) {
      if (deps.signal?.aborted) throw caught;
      error =
        token === null && caught instanceof SourceError && /(40[13]|30[1278])/.test(caught.message)
          ? "Reddit refused anonymous reads: add a free Reddit app (REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET)"
          : `Reddit ${failure(caught)}`;
      break;
    }
  }
  const unique = [...new Map(threads.map((thread) => [thread.id, thread])).values()];
  return {
    threads: unique,
    report: { ok: error === null, read: unique.length, kept: 0, error },
  };
}

/** Hacker News: the front page and the last 48 hours' stories with 20 points or more. */
export async function readHackerNews(deps: SourceDeps): Promise<SourceResult> {
  const since = Math.floor(deps.now().getTime() / 1000) - HN_WINDOW_S;
  const urls = [
    `https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=${HN_HITS}`,
    `https://hn.algolia.com/api/v1/search?tags=story&numericFilters=created_at_i>${since},points>20&hitsPerPage=${HN_HITS}`,
  ];
  const threads: IdeaThread[] = [];
  let error: string | null = null;
  for (const [index, url] of urls.entries()) {
    if (index > 0) await deps.wait(REQUEST_SPACING_MS, deps.signal);
    try {
      threads.push(...hackerNewsThreads(await getJson(deps, url)));
    } catch (caught) {
      if (deps.signal?.aborted) throw caught;
      error = `Hacker News ${failure(caught)}`;
      break;
    }
  }
  const unique = [...new Map(threads.map((thread) => [thread.id, thread])).values()];
  return {
    threads: unique,
    report: { ok: error === null, read: unique.length, kept: 0, error },
  };
}
