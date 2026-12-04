import {
  RESEARCH_HANDLE_RE,
  RESEARCH_PLATFORMS,
  type ResearchPlatform,
} from "../research/research";

// Research pages on the six platforms, read from a pasted link or an `@handle`. Pure: nothing here
// fetches a URL. The studio agent builds the profile URL it hands to `cm` with
// `researchProfileUrl`, from a handle that passed `RESEARCH_HANDLE_RE`, so free text never reaches
// a command line.

/** A research page as a link or a handle names it. The handle is stored lowercased. */
export interface ResearchProfile {
  platform: ResearchPlatform;
  /** Without a leading `@`, lowercased. */
  handle: string;
  /** The canonical profile URL (`researchProfileUrl`). */
  profileUrl: string;
}

/** Hosts of each platform's profile pages; each also matches with `www.` or `m.` in front. */
const PROFILE_HOSTS: Readonly<Record<ResearchPlatform, readonly string[]>> = {
  instagram: ["instagram.com"],
  tiktok: ["tiktok.com"],
  youtube: ["youtube.com"],
  facebook: ["facebook.com"],
  threads: ["threads.net", "threads.com"],
  x: ["x.com", "twitter.com"],
};

/** First path segments that are pages of the platform itself, not a profile. */
const RESERVED_SEGMENTS: Readonly<Record<ResearchPlatform, ReadonlySet<string>>> = {
  instagram: new Set([
    "p",
    "reel",
    "reels",
    "tv",
    "stories",
    "explore",
    "accounts",
    "direct",
    "about",
    "developer",
    "legal",
  ]),
  tiktok: new Set(["video", "tag", "music", "discover", "explore", "search", "login", "foryou"]),
  youtube: new Set(["watch", "shorts", "results", "feed", "playlist", "embed", "live", "hashtag"]),
  facebook: new Set([
    "watch",
    "reel",
    "share",
    "groups",
    "events",
    "marketplace",
    "gaming",
    "login",
    "help",
    "profile.php",
    "pages",
    "story.php",
    "photo",
    "photo.php",
    "video.php",
  ]),
  threads: new Set(["login", "search", "activity", "settings", "post"]),
  x: new Set([
    "home",
    "i",
    "search",
    "explore",
    "settings",
    "intent",
    "share",
    "login",
    "notifications",
    "messages",
    "hashtag",
    "compose",
  ]),
};

/** Platforms whose profile path puts `@` before the handle (`tiktok.com/@name`). */
const AT_PATH: ReadonlySet<ResearchPlatform> = new Set(["tiktok", "youtube", "threads"]);

/**
 * The canonical profile URL of a page: the one the studio agent passes to `cm research page`.
 * `handle` must already pass `RESEARCH_HANDLE_RE`; it is lowercased.
 */
export function researchProfileUrl(platform: ResearchPlatform, handle: string): string {
  const h = handle.toLowerCase();
  switch (platform) {
    case "instagram":
      return `https://www.instagram.com/${h}/`;
    case "tiktok":
      return `https://www.tiktok.com/@${h}`;
    case "youtube":
      return `https://www.youtube.com/@${h}`;
    case "facebook":
      return `https://www.facebook.com/${h}`;
    case "threads":
      return `https://www.threads.net/@${h}`;
    case "x":
      return `https://x.com/${h}`;
  }
}

function profileOf(platform: ResearchPlatform, raw: string): ResearchProfile | null {
  const handle = raw.replace(/^@/, "").toLowerCase();
  if (!RESEARCH_HANDLE_RE.test(handle) || RESERVED_SEGMENTS[platform].has(handle)) return null;
  return { platform, handle, profileUrl: researchProfileUrl(platform, handle) };
}

interface ParsedUrl {
  protocol: string;
  hostname: string;
  pathname: string;
  username: string;
  password: string;
  port: string;
}

function parseUrl(input: string): ParsedUrl | null {
  const { URL } = globalThis as unknown as { URL: new (input: string) => ParsedUrl };
  try {
    return new URL(input);
  } catch {
    return null;
  }
}

function platformOfHost(hostname: string): ResearchPlatform | null {
  const host = hostname.toLowerCase();
  const bare = host.startsWith("www.")
    ? host.slice(4)
    : host.startsWith("m.")
      ? host.slice(2)
      : host;
  for (const platform of RESEARCH_PLATFORMS) {
    if (PROFILE_HOSTS[platform].includes(bare)) return platform;
  }
  return null;
}

/**
 * Reads a research page from what a person pasted: a profile link on one of the six platforms
 * (`instagram.com/<h>`, `tiktok.com/@<h>`, `youtube.com/@<h>`, `facebook.com/<h>`,
 * `threads.net/@<h>` or `threads.com/@<h>`, `x.com/<h>` or `twitter.com/<h>`, with or without the
 * scheme), or a handle with or without `@` when `platform` is given. A link must be on the
 * platform named by `platform`, when given. Null for anything else, including links to a post or
 * to a page of the platform itself.
 */
export function parseResearchProfile(
  input: string,
  platform?: ResearchPlatform,
): ResearchProfile | null {
  const trimmed = input.trim();
  if (trimmed === "" || trimmed.length > 2_048) return null;
  // `@name`, or a name without a slash that is not a platform's host, is a handle.
  if (trimmed.startsWith("@") || (!trimmed.includes("/") && platformOfHost(trimmed) === null)) {
    return platform === undefined ? null : profileOf(platform, trimmed);
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = parseUrl(withScheme);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  if (url.username !== "" || url.password !== "" || url.port !== "") return null;
  const linked = platformOfHost(url.hostname);
  if (linked === null || (platform !== undefined && platform !== linked)) return null;
  const segments = url.pathname.split("/").filter((segment) => segment !== "");
  const first = segments[0];
  if (first === undefined) return null;
  let raw: string;
  try {
    raw = decodeURIComponent(first);
  } catch {
    return null;
  }
  if (AT_PATH.has(linked) && !raw.startsWith("@")) return null;
  return profileOf(linked, raw);
}
