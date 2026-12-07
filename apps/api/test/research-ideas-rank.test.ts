import type { StoredIdeaCandidate } from "@loomcast/db";
import { describe, expect, it } from "vitest";
import {
  creatorKey,
  type IdeaPost,
  type IdeaThread,
  keepBest,
  nicheFit,
  nicheTerms,
  provenReasons,
  rankIdeas,
  scoreIdea,
  sumPoints,
  trendingReasons,
} from "../src/modules/research/ideas/rank";
import { refinedCandidates } from "../src/modules/research/ideas/service";
import {
  concepts,
  cosine,
  features,
  headline,
  stem,
  tokens,
} from "../src/modules/research/ideas/text";

const NOW = new Date("2026-12-07T12:00:00.000Z");
const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

let n = 0;
function post(handle: string, caption: string, outlier: number, overrides: Partial<IdeaPost> = {}) {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    pageId: `10000000-0000-4000-8000-${handle.length.toString().padStart(12, "0")}`,
    handle,
    platform: "instagram",
    url: `https://www.instagram.com/reel/${handle}${n}/`,
    caption,
    hook: null,
    topic: null,
    tags: [],
    summary: null,
    views: Math.round(outlier * 50_000),
    outlier,
    postedAt: new Date(NOW.getTime() - 3 * DAY),
    firstSeenAt: new Date(NOW.getTime() - 3 * DAY),
    pageRelevance: 0.8,
    ...overrides,
  } satisfies IdeaPost;
}

function thread(
  title: string,
  score: number,
  hoursAgo: number,
  overrides: Partial<IdeaThread> = {},
) {
  n += 1;
  return {
    id: `reddit:t3_${n}`,
    source: "reddit",
    community: "r/askscience",
    title,
    url: `https://www.reddit.com/r/askscience/comments/${n}/`,
    score,
    comments: Math.round(score / 10),
    postedAt: new Date(NOW.getTime() - hoursAgo * HOUR),
    ...overrides,
  } satisfies IdeaThread;
}

const niche = nicheTerms({
  statement: "3D explainers of how machines work",
  keywords: ["engines", "nuclear", "tanks", "physics"],
  topics: ["war machines"],
  exclusions: ["politics"],
});
const options = { now: NOW, windowDays: 30, outlierMin: 10, minPages: 2, perDay: 5 };

describe("idea words", () => {
  it("stems plurals and verb endings and maps words to concepts", () => {
    expect(stem("engines")).toBe("engine");
    expect(stem("batteries")).toBe("battery");
    expect(stem("boiling")).toBe("boil");
    expect(tokens("How the ENGINES work! #cars https://x.co/abc @someone")).toEqual([
      "engine",
      "car",
    ]);
    expect(concepts(tokens("the motor and its pistons"))).toEqual(["engine"]);
    expect(concepts(tokens("inside a fission reactor"))).toEqual(["nuclear"]);
  });

  it("finds meaning shared by different words", () => {
    const a = new Map(features("How a car motor turns fuel into motion").map((f) => [f, 1]));
    const b = new Map(features("What the pistons in an engine do").map((f) => [f, 1]));
    expect(cosine(a, b)).toBeGreaterThan(0);
  });

  it("cuts a headline from a caption without hashtags or calls to action", () => {
    expect(
      headline("Why tanks still use rifled barrels. Comment TANK and I'll send you more #tank"),
    ).toBe("Why tanks still use rifled barrels");
    expect(headline("TIL that the Eiffel Tower grows in summer")).toBe(
      "the Eiffel Tower grows in summer",
    );
    expect(headline("Ask HN: How do jet engines start?")).toBe("How do jet engines start?");
  });

  it("treats the same handle on two platforms as one creator", () => {
    expect(creatorKey("so.thats.how")).toBe(creatorKey("sothatshow"));
    expect(creatorKey("Animagraffs_Official")).toBe("animagraffs");
    expect(creatorKey("ab")).toBe("ab");
  });
});

describe("idea scores", () => {
  it("adds its reasons up to the score, and more pages score higher", () => {
    const base = {
      views: 26_000_000,
      bestOutlier: 40,
      newestAgeDays: 2,
      windowDays: 30,
      nicheFit: 1,
    };
    const seven = provenReasons({ ...base, pages: 7 });
    const two = provenReasons({ ...base, pages: 2 });
    expect(sumPoints(seven)).toBeGreaterThan(sumPoints(two));
    expect(seven.map((reason) => reason.label)).toEqual([
      "7 pages broke out with it",
      "26M views on its posts",
      "best post 40× its page's median",
      "newest breakout 2 days ago",
      "fits the niche",
    ]);
    expect(
      sumPoints(
        provenReasons({ ...base, pages: 64, views: 1e12, bestOutlier: 1e6, newestAgeDays: 0 }),
      ),
    ).toBe(100);
    const trending = trendingReasons({
      bestPerHour: 1_000,
      bestCommunity: "r/space",
      comments: 5_000,
      threads: 4,
      nicheFit: 1,
      nicheWords: ["space"],
    });
    expect(sumPoints(trending)).toBe(100);
  });

  it("scores both kinds together above either alone, never over 100", () => {
    const evidence = rankIdeas(
      [
        post("engine.lab", "How a car engine works, piston by piston", 40),
        post("motor.facts", "The car engine explained: pistons and crankshaft", 25),
      ],
      [thread("How does a car engine actually work?", 6_000, 4)],
      niche,
      options,
    ).kept[0]?.evidence;
    if (evidence === undefined) throw new Error("no idea");
    const both = scoreIdea({
      evidence,
      outlierMin: 10,
      windowDays: 30,
      now: NOW,
      nicheFit: 1,
      nicheWords: ["engine"],
    });
    const posts = scoreIdea({
      evidence: evidence.filter((item) => item.kind === "post"),
      outlierMin: 10,
      windowDays: 30,
      now: NOW,
      nicheFit: 1,
      nicheWords: ["engine"],
    });
    expect(both.type).toBe("both");
    expect(both.score).toBeGreaterThan(posts.score);
    expect(both.score).toBeLessThanOrEqual(100);
    expect(sumPoints(both.reasons)).toBe(both.score);
  });

  it("measures niche fit and refuses exclusions", () => {
    const fit = (text: string) => nicheFit(niche, new Set(features(text)), text);
    expect(fit("How a nuclear reactor works").fit).toBeGreaterThan(0.6);
    expect(fit("How a nuclear reactor works").words).toContain("nuclear");
    expect(fit("Celebrity wedding photos").fit).toBe(0);
    expect(fit("Nuclear politics this week").fit).toBe(-1);
    const unnamed = nicheTerms({ statement: null, keywords: [], topics: [], exclusions: [] });
    const jet = "Why a jet engine is so loud";
    expect(nicheFit(unnamed, new Set(features(jet)), jet)).toEqual({
      fit: 0.65,
      words: ["engine"],
    });
    expect(nicheFit(unnamed, new Set(features("A new JavaScript bundler")), "x").fit).toBe(0);
  });
});

describe("ranking the day's ideas", () => {
  it("keeps a topic several creators broke out with, across platforms, and drops one page's luck", () => {
    const ranked = rankIdeas(
      [
        post("engine.lab", "How a car engine works, piston by piston", 40),
        post("enginelab", "Car engine: the four strokes", 12, { platform: "tiktok" }),
        post("motor.facts", "The car engine explained: pistons and crankshaft", 25),
        post("gear.heads", "Inside a car engine in 60 seconds", 15),
        // One page's luck: a single creator.
        post("ocean.page", "How deep is the Mariana trench really", 300),
        post("ocean.page", "Mariana trench pressure explained", 200),
        // Old: outside the window.
        post("old.page", "How a car engine works", 90, {
          postedAt: new Date(NOW.getTime() - 40 * DAY),
        }),
        // Not a breakout.
        post("slow.page", "How a car engine works", 1.2),
      ],
      [],
      niche,
      options,
    );
    expect(ranked.kept).toHaveLength(1);
    const [idea] = ranked.kept;
    expect(idea?.type).toBe("proven");
    // engine.lab and enginelab are one creator.
    expect(idea?.stats.pages).toBe(3);
    expect(idea?.stats.posts).toBe(4);
    expect(idea?.stats.platforms).toEqual(["instagram", "tiktok"]);
    expect(idea?.stats.bestOutlier).toBe(40);
    expect(idea?.evidence.map((item) => item.kind === "post" && item.handle)).not.toContain(
      "old.page",
    );
    expect(idea?.title).toBe("How a car engine works, piston by piston");
    expect(idea?.nicheTerms).toContain("engine");
    expect(ranked.counts).toMatchObject({ posts: 7, breakouts: 6 });
  });

  it("does not join a creator's posts through their sign-off hashtags", () => {
    const signOff = "#hardware #electronics #engineering";
    const posts = [
      post("blue.print", `Build a servo counter ${signOff}`, 50),
      post("blue.print", `DIY plant moisture detector ${signOff}`, 40),
      post("blue.print", `Home panel display with ESP32 ${signOff}`, 30),
      post("blue.print", `Weather station from scratch ${signOff}`, 2),
      post("blue.print", `Tiny game console ${signOff}`, 2),
      post("other.page", `Why candle flames point up ${signOff}`, 20),
    ];
    const ranked = rankIdeas(posts, [], niche, { ...options, minPages: 1, perDay: 10 });
    const sizes = ranked.candidates.map((candidate) => candidate.stats.posts).sort();
    expect(sizes.every((size) => size === 1)).toBe(true);
  });

  it("ranks trending threads by velocity and niche fit, and joins them to a proven topic", () => {
    const ranked = rankIdeas(
      [
        post("engine.lab", "How a car engine works, piston by piston", 40),
        post("motor.facts", "The car engine explained: pistons and crankshaft", 25),
      ],
      [
        thread("Car engine teardown: what each piston does", 4_000, 5),
        thread("How a nuclear reactor stays cool when the power fails", 8_000, 6, {
          community: "r/engineering",
        }),
        thread("Celebrity spotted at the airport", 50_000, 3),
        thread("Old news about tanks", 9_000, 60),
        thread("Tank armour thread with no votes", 2, 10),
      ],
      niche,
      options,
    );
    const types = Object.fromEntries(ranked.kept.map((idea) => [idea.title, idea.type]));
    expect(types).toEqual({
      "How a car engine works, piston by piston": "both",
      "How a nuclear reactor stays cool when the power fails": "trending",
    });
    const nuclear = ranked.kept.find((idea) => idea.type === "trending");
    expect(nuclear?.key.startsWith("t:")).toBe(true);
    expect(nuclear?.stats.bestPerHour).toBeCloseTo(1_333.3, 1);
    expect(ranked.counts).toMatchObject({ threads: 5, threadsKept: 3 });
  });

  it("is deterministic", () => {
    const input = [
      post("a.page", "How a submarine dives and surfaces", 30),
      post("b.page", "Submarine ballast tanks explained", 15),
    ];
    const first = rankIdeas(input, [], niche, options);
    const second = rankIdeas(input, [], niche, options);
    expect(second).toEqual(first);
  });
});

function candidate(
  key: string,
  type: StoredIdeaCandidate["type"],
  score: number,
): StoredIdeaCandidate {
  return {
    key,
    type,
    title: key,
    angle: "",
    score,
    reasons: [{ label: key, points: score }],
    stats: {
      pages: 2,
      posts: 2,
      views: 0,
      bestOutlier: null,
      platforms: [],
      threads: 0,
      upvotes: 0,
      comments: 0,
      bestPerHour: null,
    },
    evidence: [],
    nicheTerms: [],
    terms: [key],
  };
}

describe("keeping the best ideas", () => {
  it("caps the day, skips dismissed topics and shows both kinds", () => {
    const ranked = [
      candidate("a", "proven", 90),
      candidate("b", "proven", 80),
      candidate("c", "proven", 70),
      candidate("d", "proven", 60),
      candidate("e", "trending", 50),
    ];
    expect(keepBest(ranked, 3).map((c) => c.key)).toEqual(["a", "b", "e"]);
    expect(keepBest(ranked, 2).map((c) => c.key)).toEqual(["a", "b"]);
    expect(keepBest(ranked, 3, (c) => c.key === "a").map((c) => c.key)).toEqual(["b", "c", "e"]);
  });

  it("re-scores a refinement from its evidence, joining candidates and dropping off-niche ones", () => {
    const ranked = rankIdeas(
      [
        post("engine.lab", "How a car engine works, piston by piston", 40),
        post("motor.facts", "The car engine explained: pistons and crankshaft", 25),
        post("sub.page", "How a submarine dives", 30),
        post("deep.page", "Submarine ballast explained", 18),
      ],
      [],
      niche,
      { ...options, perDay: 10 },
    );
    expect(ranked.candidates).toHaveLength(2);
    const refined = refinedCandidates(
      ranked.candidates,
      [
        {
          candidateIds: ["c1", "c2", "c7"],
          title: "Machines that move: engines and submarines",
          angle: "One video, two machines.",
          inNiche: true,
        },
        { candidateIds: ["c2"], title: "Repeat", angle: "Already used.", inNiche: true },
      ],
      { outlierMin: 10, windowDays: 30, now: NOW },
    );
    expect(refined).toHaveLength(1);
    expect(refined[0]?.title).toBe("Machines that move: engines and submarines");
    expect(refined[0]?.stats.pages).toBe(4);
    expect(refined[0]?.score).toBe(sumPoints(refined[0]?.reasons ?? []));
    expect(
      refinedCandidates(
        ranked.candidates,
        [{ candidateIds: ["c1"], title: "Off topic", angle: "No.", inNiche: false }],
        { outlierMin: 10, windowDays: 30, now: NOW },
      ),
    ).toEqual([]);
  });
});
