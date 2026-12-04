import { z } from "zod";
import { REFERENCE_URL_MAX_LENGTH } from "./reference-url";

/**
 * Hosts a studio source link may point at. Each also matches with a leading `www.` or `m.`, and
 * nothing else: no other subdomain, so `instagram.com.example.net` and `evil-instagram.com` fail.
 */
export const STUDIO_SOURCE_HOSTS = [
  "instagram.com",
  "facebook.com",
  "fb.watch",
  "threads.net",
  "threads.com",
  "tiktok.com",
  "youtube.com",
  "youtu.be",
  "x.com",
  "twitter.com",
] as const;

/** The parts of the WHATWG `URL` this module reads. */
interface ParsedUrl {
  protocol: string;
  username: string;
  password: string;
  hostname: string;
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

/**
 * Whether `url` is a public post link a studio tool may fetch: an absolute `https` URL of one of
 * `STUDIO_SOURCE_HOSTS` (or its `www.` or `m.` form), without credentials or a port. Pure: it never
 * fetches the URL. The server checks it before storing a source and the studio agent again before
 * it runs a tool on one.
 */
export function isStudioSourceUrl(url: string): boolean {
  if (url.length === 0 || url.length > REFERENCE_URL_MAX_LENGTH || url !== url.trim()) {
    return false;
  }
  // Only the exact scheme: `new URL` would also accept `https:instagram.com` or backslashes.
  if (!url.toLowerCase().startsWith("https://") || url.includes("\\")) {
    return false;
  }
  const parsed = parseUrl(url);
  if (parsed === null || parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "" || parsed.port !== "") return false;
  const host = parsed.hostname.toLowerCase();
  const bare = host.startsWith("www.")
    ? host.slice(4)
    : host.startsWith("m.")
      ? host.slice(2)
      : host;
  return (STUDIO_SOURCE_HOSTS as readonly string[]).includes(bare);
}

/** A studio source link: see `isStudioSourceUrl`. */
export const StudioSourceUrlSchema = z
  .string()
  .trim()
  .max(REFERENCE_URL_MAX_LENGTH)
  .refine(isStudioSourceUrl, {
    message:
      "Use a public https link to an Instagram, Facebook, Threads, TikTok, YouTube or X post",
  });
