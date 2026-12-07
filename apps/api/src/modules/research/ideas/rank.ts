import {
  RESEARCH_BREAKOUT_OUTLIER,
  RESEARCH_IDEA_LIMITS,
  type ResearchIdeaEvidence,
  type ResearchIdeaPostEvidence,
  type ResearchIdeaReason,
  type ResearchIdeaStats,
  type ResearchIdeaThreadEvidence,
  type ResearchIdeaType,
  type ResearchPlatform,
  type ResearchTrendSource,
} from "@loomcast/contracts";
import type { StoredIdeaCandidate } from "@loomcast/db";
import {
  addTo,
  cosine,
  featureLabel,
  features,
  hasConcept,
  headline,
  isExplainerPhrasing,
  tokens,
  type Vector,
} from "./text";

// The rules behind the daily ideas: cluster the window's breakouts of tracked pages by topic,
// keep the topics several creators won with (proven), cluster the public threads (trending), join
// the two where they meet (both), score each 0 to 100 with its reasons and keep the best few. Pure
// and deterministic: the same inputs always give the same ideas.

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** A tracked page's post as the rules read it. Texts are third-party. */
export interface IdeaPost {
  id: string;
  pageId: string;
  handle: string;
  platform: ResearchPlatform;
  url: string | null;
  caption: string | null;
  hook: string | null;
  topic: string | null;
  tags: readonly string[];
  /** The extraction's summary or transcript start, when one ran. */
  summary: string | null;
  views: number | null;
  outlier: number | null;
  postedAt: Date | null;
  firstSeenAt: Date;
  /** The page's relevance to the niche (0 to 1), when scored. */
  pageRelevance: number | null;
}

/** A public thread as the rules read it. The title is third-party. */
export interface IdeaThread {
  id: string;
  source: ResearchTrendSource;
  community: string;
  title: string;
  url: string;
  score: number;
  comments: number;
  postedAt: Date;
}

/** The niche as features: what it is about and what it excludes. */
export interface NicheTerms {
  named: boolean;
  /** Feature → the niche word it came from. */
  terms: Map<string, string>;
  exclusions: Set<string>;
}

export interface RankOptions {
  now: Date;
  windowDays: number;
  outlierMin: number;
  minPages: number;
  perDay: number;
  /** Candidates a person dismissed: never kept, so another idea takes the slot. */
  skip?: (candidate: StoredIdeaCandidate) => boolean;
}

export interface Ranked {
  /** Every candidate, best first. */
  candidates: StoredIdeaCandidate[];
  /** The day's ideas: the best `perDay`, with both kinds when both exist. */
  kept: StoredIdeaCandidate[];
  /** Posts in the window, breakouts among them, and threads read and kept. */
  counts: { posts: number; breakouts: number; threads: number; threadsKept: number };
}

/** Posts in two clusters this similar (cosine of their centroids) are one topic. */
export const POST_JOIN = 0.3;
/** Threads this similar to each other are one topic. */
export const THREAD_JOIN = 0.35;
/** A thread cluster this similar to a proven topic makes it `both`. */
export const BOTH_JOIN = 0.22;
/** Threads older than this are not trending. */
export const THREAD_MAX_AGE_MS = 48 * HOUR_MS;
/** A thread needs this many upvotes an hour, or `THREAD_MIN_SCORE` upvotes, to count. */
export const THREAD_MIN_PER_HOUR = 3;
export const THREAD_MIN_SCORE = 300;
/** A creator's feature in this share of their posts (of 5 or more) is boilerplate. */
const BOILERPLATE_SHARE = 0.4;

/**
 * One creator across platforms: the handle lowercased with only letters and digits, without an
 * "official" suffix, so `@so.thats.how` on Instagram and `@sothatshow` on TikTok are one.
 */
export function creatorKey(handle: string): string {
  const bare = handle.toLowerCase().replace(/[^a-z0-9]/g, "");
  const trimmed = bare.replace(/official$/, "");
  return trimmed.length >= 3 ? trimmed : bare;
}

/** Upvotes an hour since posting, at least one hour in. */
export function perHour(thread: Pick<IdeaThread, "score" | "postedAt">, now: Date): number {
  const hours = Math.max(1, (now.getTime() - thread.postedAt.getTime()) / HOUR_MS);
  return thread.score / hours;
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** "1.2M", "45K", "950". */
export function shortCount(value: number): string {
  if (value >= 1e9) return `${round1(value / 1e9)}B`;
  if (value >= 1e6) return `${round1(value / 1e6)}M`;
  if (value >= 1e3) return `${Math.round(value / 1e3)}K`;
  return String(Math.round(value));
}

// ---------------------------------------------------------------------------------------------
// Scores. Each part is rounded to a tenth and the score is their sum, so the reasons add up.

/**
 * A proven topic, 0 to 100: winning pages (log2, full at 8) 40, total views (full at 100M) 25,
 * best outlier (log10, full at 100×) 20, freshness of its newest post 10, niche fit 5.
 */
export function provenReasons(input: {
  pages: number;
  views: number;
  bestOutlier: number;
  newestAgeDays: number;
  windowDays: number;
  nicheFit: number;
}): ResearchIdeaReason[] {
  const pages = round1(40 * clamp01(Math.log2(Math.max(1, input.pages)) / 3));
  const reach = round1(25 * clamp01((Math.log10(Math.max(1, input.views)) - 4) / 4));
  const strength = round1(20 * clamp01(Math.log10(Math.max(1, input.bestOutlier)) / 2));
  const fresh = round1(10 * clamp01(1 - input.newestAgeDays / input.windowDays));
  const fit = round1(5 * clamp01(input.nicheFit));
  const age = Math.max(0, Math.round(input.newestAgeDays));
  return [
    {
      label: `${input.pages} ${input.pages === 1 ? "page" : "pages"} broke out with it`,
      points: pages,
    },
    { label: `${shortCount(input.views)} views on its posts`, points: reach },
    { label: `best post ${round1(input.bestOutlier)}× its page's median`, points: strength },
    {
      label: `newest breakout ${age === 0 ? "today" : `${age} ${age === 1 ? "day" : "days"} ago`}`,
      points: fresh,
    },
    ...(fit > 0 ? [{ label: "fits the niche", points: fit }] : []),
  ].filter((reason) => reason.points > 0 || reason.label.includes("pages"));
}

/**
 * A trending topic, 0 to 100: best upvotes an hour (log10, full at 1,000/h) 45, comments (full
 * near 3,000) 15, threads about it (full at 4) 10, niche fit 30.
 */
export function trendingReasons(input: {
  bestPerHour: number;
  bestCommunity: string;
  comments: number;
  threads: number;
  nicheFit: number;
  nicheWords: readonly string[];
}): ResearchIdeaReason[] {
  const velocity = round1(45 * clamp01(Math.log10(1 + input.bestPerHour) / 3));
  const talk = round1(15 * clamp01(Math.log10(1 + input.comments) / 3.5));
  const spread = round1(10 * clamp01((input.threads - 1) / 3));
  const fit = round1(30 * clamp01(input.nicheFit));
  const reasons: ResearchIdeaReason[] = [
    {
      label: `${shortCount(input.bestPerHour)} upvotes an hour on ${input.bestCommunity}`,
      points: velocity,
    },
    { label: `${shortCount(input.comments)} comments`, points: talk },
  ];
  if (spread > 0) reasons.push({ label: `${input.threads} threads about it`, points: spread });
  if (fit > 0) {
    reasons.push({
      label:
        input.nicheWords.length > 0
          ? `fits the niche: ${input.nicheWords.slice(0, 3).join(", ")}`
          : "reads like an explainer",
      points: fit,
    });
  }
  return reasons;
}

export function sumPoints(reasons: readonly ResearchIdeaReason[]): number {
  return Math.min(100, round1(reasons.reduce((sum, reason) => sum + reason.points, 0)));
}

// ---------------------------------------------------------------------------------------------
// Niche fit

/**
 * How well `text` fits the niche, 0 to 1, and the niche words it matched. Without a named niche a
 * topic fits halfway when it names a science or engineering concept of the lexicon (explainer
 * phrasing a little more), else not at all. An exclusion makes it -1.
 */
export function nicheFit(
  niche: NicheTerms,
  featureSet: ReadonlySet<string>,
  text: string,
): { fit: number; words: string[] } {
  for (const excluded of niche.exclusions)
    if (featureSet.has(excluded)) return { fit: -1, words: [] };
  const explainer = isExplainerPhrasing(text) ? 0.15 : 0;
  // Without a named niche, the lexicon's science and engineering concepts stand in for it.
  if (!niche.named) {
    const found = hasConcept(featureSet);
    return found.length === 0 ? { fit: 0, words: [] } : { fit: 0.5 + explainer, words: found };
  }
  const words = new Set<string>();
  for (const [feature, word] of niche.terms) if (featureSet.has(feature)) words.add(word);
  if (words.size === 0) return { fit: 0, words: [] };
  return { fit: clamp01(0.45 + 0.2 * words.size + explainer), words: [...words] };
}

// ---------------------------------------------------------------------------------------------
// Vectors and clustering

interface Doc<T> {
  item: T;
  features: string[];
  vector: Vector;
}

function weighted(parts: readonly [string | null | undefined, number][]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [text, weight] of parts) {
    if (text === null || text === undefined || text.trim() === "") continue;
    for (const feature of features(text)) addTo(counts, feature, weight);
  }
  return counts;
}

function postFeatures(post: IdeaPost): Map<string, number> {
  return weighted([
    [post.topic, 3],
    [post.hook, 2],
    [post.caption, 1],
    [post.tags.join(" "), 1],
    [post.summary, 0.5],
  ]);
}

function threadFeatures(thread: IdeaThread): Map<string, number> {
  return weighted([[thread.title, 2]]);
}

/** Inverse document frequency over every document: `ln(1 + N / df)`. */
function idfOf(documents: readonly Map<string, number>[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const doc of documents) for (const key of doc.keys()) df.set(key, (df.get(key) ?? 0) + 1);
  const idf = new Map<string, number>();
  for (const [key, n] of df) idf.set(key, Math.log(1 + documents.length / n));
  return idf;
}

/** tf-idf with sublinear tf, unit length; features that occur once in the corpus are dropped. */
function vectorOf(counts: Map<string, number>, idf: Map<string, number>, df: Map<string, number>) {
  const vector: Vector = new Map();
  for (const [key, count] of counts) {
    if ((df.get(key) ?? 0) < 2 && !key.startsWith("concept:")) continue;
    vector.set(key, (1 + Math.log(count)) * (idf.get(key) ?? 0));
  }
  let sum = 0;
  for (const value of vector.values()) sum += value * value;
  const length = Math.sqrt(sum);
  if (length > 0) for (const [key, value] of vector) vector.set(key, value / length);
  return vector;
}

interface Cluster<T> {
  docs: Doc<T>[];
  centroid: Vector;
}

function addDoc<T>(cluster: Cluster<T>, doc: Doc<T>) {
  cluster.docs.push(doc);
  for (const [key, value] of doc.vector) addTo(cluster.centroid, key, value);
}

/**
 * Greedy clustering in the given order (strongest first): each doc joins the most similar cluster
 * at `join` or more, else starts one; then clusters at `join` or more are merged.
 */
export function cluster<T>(docs: readonly Doc<T>[], join: number): Cluster<T>[] {
  const clusters: Cluster<T>[] = [];
  for (const doc of docs) {
    if (doc.vector.size === 0) continue;
    let best: Cluster<T> | null = null;
    let bestSim = join;
    for (const candidate of clusters) {
      const sim = cosine(candidate.centroid, doc.vector);
      if (sim >= bestSim) {
        best = candidate;
        bestSim = sim;
      }
    }
    if (best === null) clusters.push({ docs: [doc], centroid: new Map(doc.vector) });
    else addDoc(best, doc);
  }
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const a = clusters[i];
        const b = clusters[j];
        if (a === undefined || b === undefined) continue;
        if (cosine(a.centroid, b.centroid) >= join) {
          for (const doc of b.docs) addDoc(a, doc);
          clusters.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return clusters;
}

/** The strongest features of a centroid, words and pairs before concepts. */
function topFeatures(centroid: Vector, count: number): string[] {
  return [...centroid.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key]) => key)
    .filter((key, index, all) => {
      // Skip a word already inside a stronger pair ("engine" after "car_engine").
      if (key.includes("_") || key.startsWith("concept:")) return true;
      return !all.slice(0, index).some((other) => other.split("_").includes(key));
    })
    .slice(0, count);
}

/** The topic's key: its two strongest features, sorted, so a topic keeps its key across days. */
export function topicKey(terms: readonly string[]): string {
  const words = terms
    .filter((term) => !term.startsWith("concept:"))
    .slice(0, 2)
    .map((term) => term.replace(/_/g, "-"));
  const concept = terms.find((term) => term.startsWith("concept:"));
  if (words.length === 0 && concept !== undefined) return concept.replace(/^concept:/, "c-");
  return words.sort().join("+") || "topic";
}

function titleCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

// ---------------------------------------------------------------------------------------------
// The ranking

function postEvidence(post: IdeaPost): ResearchIdeaPostEvidence {
  return {
    kind: "post",
    postId: post.id,
    pageId: post.pageId,
    handle: post.handle,
    platform: post.platform,
    url: post.url,
    caption: post.caption === null ? null : cut(post.caption, RESEARCH_IDEA_LIMITS.caption),
    views: post.views,
    outlier: post.outlier === null ? null : round1(post.outlier),
    postedAt: (post.postedAt ?? post.firstSeenAt).toISOString(),
    coverUrl: null,
  };
}

function threadEvidence(thread: IdeaThread, now: Date): ResearchIdeaThreadEvidence {
  return {
    kind: "thread",
    id: thread.id,
    source: thread.source,
    community: thread.community,
    title: cut(thread.title, RESEARCH_IDEA_LIMITS.threadTitle),
    url: thread.url,
    score: thread.score,
    comments: thread.comments,
    postedAt: thread.postedAt.toISOString(),
    perHour: round1(perHour(thread, now)),
  };
}

/** The numbers of an idea from its evidence (posts count only winning pages). */
export function statsOf(
  evidence: readonly ResearchIdeaEvidence[],
  outlierMin: number,
): ResearchIdeaStats {
  const posts = evidence.filter((item): item is ResearchIdeaPostEvidence => item.kind === "post");
  const threads = evidence.filter(
    (item): item is ResearchIdeaThreadEvidence => item.kind === "thread",
  );
  const winners = new Set(
    posts
      .filter((post) => (post.outlier ?? 0) >= outlierMin)
      .map((post) => creatorKey(post.handle)),
  );
  const outliers = posts.map((post) => post.outlier ?? 0);
  return {
    pages: winners.size,
    posts: posts.length,
    views: posts.reduce((sum, post) => sum + (post.views ?? 0), 0),
    bestOutlier: outliers.length === 0 ? null : Math.max(...outliers),
    platforms: [...new Set(posts.map((post) => post.platform))].sort(),
    threads: threads.length,
    upvotes: threads.reduce((sum, thread) => sum + thread.score, 0),
    comments: threads.reduce((sum, thread) => sum + thread.comments, 0),
    bestPerHour: threads.length === 0 ? null : Math.max(...threads.map((thread) => thread.perHour)),
  };
}

/**
 * Scores an idea from its evidence alone (the refinement's ideas go through it again), so a model
 * never sets a number. Proven parts need posts; trending parts need threads; `both` adds a quarter
 * of the weaker side to the stronger one.
 */
export function scoreIdea(input: {
  evidence: readonly ResearchIdeaEvidence[];
  outlierMin: number;
  windowDays: number;
  now: Date;
  nicheFit: number;
  nicheWords: readonly string[];
}): {
  type: ResearchIdeaType;
  score: number;
  reasons: ResearchIdeaReason[];
  stats: ResearchIdeaStats;
} {
  const stats = statsOf(input.evidence, input.outlierMin);
  const posts = input.evidence.filter((item) => item.kind === "post");
  const threads = input.evidence.filter(
    (item): item is ResearchIdeaThreadEvidence => item.kind === "thread",
  );
  const proven =
    posts.length === 0
      ? null
      : provenReasons({
          pages: stats.pages,
          views: stats.views,
          bestOutlier: stats.bestOutlier ?? 0,
          newestAgeDays: Math.min(
            ...posts.map(
              (post) =>
                (input.now.getTime() - Date.parse(post.postedAt ?? input.now.toISOString())) /
                DAY_MS,
            ),
          ),
          windowDays: input.windowDays,
          nicheFit: input.nicheFit,
        });
  const best = [...threads].sort((a, b) => b.perHour - a.perHour)[0];
  const trending =
    best === undefined
      ? null
      : trendingReasons({
          bestPerHour: best.perHour,
          bestCommunity: best.community,
          comments: stats.comments,
          threads: threads.length,
          nicheFit: input.nicheFit,
          nicheWords: input.nicheWords,
        });
  if (proven !== null && trending !== null) {
    const p = sumPoints(proven);
    const t = sumPoints(trending);
    const [strong, weak] = p >= t ? [proven, t] : [trending, p];
    const bonus = round1(Math.min(100 - sumPoints(strong), weak / 4));
    const reasons = [
      ...strong,
      {
        label:
          p >= t
            ? `also trending: ${shortCount(best?.perHour ?? 0)} upvotes an hour`
            : `also proven on ${stats.pages} ${stats.pages === 1 ? "page" : "pages"}`,
        points: bonus,
      },
    ];
    return { type: "both", score: sumPoints(reasons), reasons, stats };
  }
  const reasons = proven ?? trending ?? [];
  return {
    type: proven === null ? "trending" : "proven",
    score: sumPoints(reasons),
    reasons,
    stats,
  };
}

/** The rules' title: the strongest post's or thread's first sentence, else its top words. */
function ruleTitle(
  posts: readonly IdeaPost[],
  threads: readonly IdeaThread[],
  terms: readonly string[],
): string {
  const fromPost = posts[0] ? headline(posts[0].hook ?? posts[0].caption ?? "") : "";
  const fromThread = threads[0] ? headline(threads[0].title) : "";
  const fallback = titleCase(terms.slice(0, 3).map(featureLabel).join(", "));
  const title = [fromPost, fromThread].find((text) => text.length >= 12) ?? fallback;
  return cut(title, RESEARCH_IDEA_LIMITS.title);
}

function ruleAngle(type: ResearchIdeaType, stats: ResearchIdeaStats, terms: readonly string[]) {
  const subject = terms.slice(0, 2).map(featureLabel).join(" and ") || "it";
  if (type === "trending") {
    return `People are talking about it right now (${stats.threads} ${stats.threads === 1 ? "thread" : "threads"}): turn it into a how-it-works explainer in our format while it is hot.`;
  }
  const proof = `Broke out on ${stats.pages} pages (${shortCount(stats.views)} views)`;
  return type === "both"
    ? `${proof} and trending today: make our own explainer of ${subject} now.`
    : `${proof}: make our own explainer of ${subject}, opening on the question the best post asked.`;
}

/**
 * The day's ideas from the window's posts and today's threads. Posts count when they are in the
 * window and beat their page's median by `RESEARCH_BREAKOUT_OUTLIER`; a topic is proven when
 * `minPages` creators beat theirs by `outlierMin` with it. Threads count when they are at most 48
 * hours old and moving. Out-of-niche topics are dropped when the niche is named.
 */
export function rankIdeas(
  posts: readonly IdeaPost[],
  threads: readonly IdeaThread[],
  niche: NicheTerms,
  options: RankOptions,
): Ranked {
  const now = options.now;
  const since = now.getTime() - options.windowDays * DAY_MS;
  const inWindow = posts.filter((post) => (post.postedAt ?? post.firstSeenAt).getTime() >= since);
  const fresh = threads.filter((thread) => {
    const age = now.getTime() - thread.postedAt.getTime();
    return (
      age >= 0 &&
      age <= THREAD_MAX_AGE_MS &&
      (perHour(thread, now) >= THREAD_MIN_PER_HOUR || thread.score >= THREAD_MIN_SCORE)
    );
  });

  // Boilerplate: a feature in 40% or more of a creator's posts (of five or more) is their sign-off.
  const postCounts = new Map(inWindow.map((post) => [post.id, postFeatures(post)]));
  const byCreator = new Map<string, IdeaPost[]>();
  for (const post of inWindow) {
    const key = creatorKey(post.handle);
    byCreator.set(key, [...(byCreator.get(key) ?? []), post]);
  }
  for (const own of byCreator.values()) {
    if (own.length < 5) continue;
    const seen = new Map<string, number>();
    for (const post of own)
      for (const key of postCounts.get(post.id)?.keys() ?? []) addTo(seen, key, 1);
    for (const [key, n] of seen) {
      if (n / own.length < BOILERPLATE_SHARE) continue;
      for (const post of own) postCounts.get(post.id)?.delete(key);
    }
  }
  // A page's own name ("#sothatshow", "blueprint") says who posted, not what about.
  const names = [...byCreator.keys()].filter((key) => key.length >= 4);
  for (const counts of postCounts.values()) {
    for (const key of [...counts.keys()]) {
      const bare = key.replace(/^concept:/, "").replace(/_/g, "");
      if (names.some((name) => bare.includes(name))) {
        counts.delete(key);
      }
    }
  }
  const threadCounts = new Map(fresh.map((thread) => [thread.id, threadFeatures(thread)]));
  const corpus = [...postCounts.values(), ...threadCounts.values()];
  const idf = idfOf(corpus);
  const df = new Map<string, number>();
  for (const doc of corpus) for (const key of doc.keys()) addTo(df, key, 1);

  const breakouts = inWindow
    .filter((post) => post.views !== null && (post.outlier ?? 0) >= RESEARCH_BREAKOUT_OUTLIER)
    .sort((a, b) => (b.outlier ?? 0) - (a.outlier ?? 0) || a.id.localeCompare(b.id));
  const postClusters = cluster(
    breakouts.map((post) => ({
      item: post,
      features: [...(postCounts.get(post.id)?.keys() ?? [])],
      vector: vectorOf(postCounts.get(post.id) ?? new Map(), idf, df),
    })),
    POST_JOIN,
  );
  const ordered = [...fresh].sort(
    (a, b) => perHour(b, now) - perHour(a, now) || a.id.localeCompare(b.id),
  );
  const threadClusters = cluster(
    ordered.map((thread) => ({
      item: thread,
      features: [...(threadCounts.get(thread.id)?.keys() ?? [])],
      vector: vectorOf(threadCounts.get(thread.id) ?? new Map(), idf, df),
    })),
    THREAD_JOIN,
  );

  const candidates: StoredIdeaCandidate[] = [];
  const usedThreadClusters = new Set<number>();

  for (const group of postClusters) {
    const winners = new Set(
      group.docs
        .filter((doc) => (doc.item.outlier ?? 0) >= options.outlierMin)
        .map((doc) => creatorKey(doc.item.handle)),
    );
    if (winners.size < options.minPages) continue;
    const terms = topFeatures(group.centroid, 8);
    const featureSet = new Set(group.docs.flatMap((doc) => doc.features));
    const text = group.docs
      .map((doc) => `${doc.item.hook ?? ""} ${doc.item.caption ?? ""}`)
      .join(" ");
    const fit = nicheFit(niche, featureSet, text);
    if (fit.fit < 0) continue;
    const relevance =
      group.docs.reduce((sum, doc) => sum + (doc.item.pageRelevance ?? 0.5), 0) / group.docs.length;
    // Tracked pages are in the niche already; only a topic far from it and from its pages drops.
    if (niche.named && fit.fit === 0 && relevance < 0.35) continue;
    // A trending cluster on the same topic makes it `both`.
    const matched: IdeaThread[] = [];
    threadClusters.forEach((threads, index) => {
      if (usedThreadClusters.has(index)) return;
      if (cosine(threads.centroid, group.centroid) < BOTH_JOIN) return;
      usedThreadClusters.add(index);
      matched.push(...threads.docs.map((doc) => doc.item));
    });
    const sortedPosts = group.docs
      .map((doc) => doc.item)
      .sort((a, b) => (b.outlier ?? 0) - (a.outlier ?? 0) || (b.views ?? 0) - (a.views ?? 0));
    const evidence: ResearchIdeaEvidence[] = [
      ...sortedPosts.slice(0, RESEARCH_IDEA_LIMITS.evidence).map(postEvidence),
      ...matched.slice(0, 4).map((thread) => threadEvidence(thread, now)),
    ];
    const fitValue = Math.max(fit.fit, niche.named ? relevance : 0);
    const scored = scoreIdea({
      evidence,
      outlierMin: options.outlierMin,
      windowDays: options.windowDays,
      now,
      nicheFit: fitValue,
      nicheWords: fit.words,
    });
    candidates.push({
      key: topicKey(terms),
      type: scored.type,
      title: ruleTitle(sortedPosts, matched, terms),
      angle: ruleAngle(scored.type, scored.stats, terms),
      score: scored.score,
      reasons: scored.reasons,
      stats: scored.stats,
      evidence,
      nicheTerms: fit.words,
      fit: fitValue,
      terms,
    });
  }

  threadClusters.forEach((group, index) => {
    if (usedThreadClusters.has(index)) return;
    const featureSet = new Set(group.docs.flatMap((doc) => doc.features));
    const text = group.docs.map((doc) => doc.item.title).join(" ");
    const fit = nicheFit(niche, featureSet, text);
    if (fit.fit <= 0) return;
    const terms = topFeatures(group.centroid, 8);
    const items = group.docs.map((doc) => doc.item);
    const evidence = items
      .slice(0, RESEARCH_IDEA_LIMITS.evidence)
      .map((thread) => threadEvidence(thread, now));
    const scored = scoreIdea({
      evidence,
      outlierMin: options.outlierMin,
      windowDays: options.windowDays,
      now,
      nicheFit: fit.fit,
      nicheWords: fit.words,
    });
    candidates.push({
      key: `t:${topicKey(terms)}`,
      type: "trending",
      title: ruleTitle([], items, terms),
      angle: ruleAngle("trending", scored.stats, terms),
      score: scored.score,
      reasons: scored.reasons,
      stats: scored.stats,
      evidence,
      nicheTerms: fit.words,
      fit: fit.fit,
      terms,
    });
  });

  // One candidate per key: the stronger one wins.
  const byKey = new Map<string, StoredIdeaCandidate>();
  for (const candidate of candidates) {
    const other = byKey.get(candidate.key);
    if (other === undefined || candidate.score > other.score) byKey.set(candidate.key, candidate);
  }
  const ranked = [...byKey.values()].sort(
    (a, b) => b.score - a.score || a.key.localeCompare(b.key),
  );
  return {
    candidates: ranked,
    kept: keepBest(ranked, options.perDay, options.skip),
    counts: {
      posts: inWindow.length,
      breakouts: breakouts.length,
      threads: threads.length,
      threadsKept: fresh.length,
    },
  };
}

/**
 * The best `perDay` candidates, skipping dismissed ones. When both proven and trending ideas exist
 * and three or more are kept, the weakest kept idea of the crowded kind gives way to the best of
 * the other, so a day always shows both kinds.
 */
export function keepBest(
  ranked: readonly StoredIdeaCandidate[],
  perDay: number,
  skip?: (candidate: StoredIdeaCandidate) => boolean,
): StoredIdeaCandidate[] {
  const open = ranked.filter((candidate) => !skip?.(candidate));
  const kept = open.slice(0, perDay);
  if (perDay < 3) return kept;
  const hasProven = (list: readonly StoredIdeaCandidate[]) =>
    list.some((candidate) => candidate.type !== "trending");
  const hasTrending = (list: readonly StoredIdeaCandidate[]) =>
    list.some((candidate) => candidate.type !== "proven");
  const rest = open.slice(perDay);
  for (const [missing, has] of [
    [hasProven, (c: StoredIdeaCandidate) => c.type !== "trending"],
    [hasTrending, (c: StoredIdeaCandidate) => c.type !== "proven"],
  ] as const) {
    if (missing(kept)) continue;
    const best = rest.find(has);
    if (best === undefined || kept.length === 0) continue;
    kept[kept.length - 1] = best;
  }
  return [...kept].sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
}

/** The niche's features from its statement, keywords and topics, and the excluded features. */
export function nicheTerms(niche: {
  statement: string | null;
  keywords: readonly string[];
  topics: readonly string[];
  exclusions: readonly string[];
}): NicheTerms {
  const terms = new Map<string, string>();
  const put = (feature: string) => {
    if (!terms.has(feature)) terms.set(feature, featureLabel(feature));
  };
  // A one-word keyword counts as itself; a phrase ("nuclear power") only as its pairs, so its
  // generic words ("power") match nothing alone. Concepts always count. The statement adds only
  // its pairs and concepts: its single words are too broad.
  const add = (text: string, words: boolean) => {
    const found = features(text);
    const single = found.filter(
      (feature) => !feature.includes("_") && !feature.startsWith("concept:"),
    );
    for (const feature of found) {
      if (feature.startsWith("concept:") || feature.includes("_")) put(feature);
      else if (words && single.length === 1 && !GENERIC_NICHE_WORDS.has(feature)) put(feature);
    }
  };
  for (const word of [...niche.keywords, ...niche.topics]) add(word, true);
  if (niche.statement !== null) add(niche.statement, false);
  const exclusions = new Set<string>();
  for (const word of niche.exclusions) for (const token of tokens(word)) exclusions.add(token);
  return {
    named: niche.statement !== null || niche.keywords.length > 0 || niche.topics.length > 0,
    terms,
    exclusions,
  };
}

const GENERIC_NICHE_WORDS = new Set(
  ["explainer", "explain", "work", "how", "3d", "page", "content", "audience", "short"].flatMap(
    (word) => tokens(word),
  ),
);
