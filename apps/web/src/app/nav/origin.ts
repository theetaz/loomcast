import { IdSchema, SKILL_NAME_RE } from "@loomcast/contracts";
import { createElement, type ReactNode } from "react";
import { z } from "zod";
import { SeriesCrumb } from "@/features/series/SeriesCrumb";
import { ProjectCrumb } from "@/features/studio-projects/ProjectCrumb";

/**
 * Where a detail page was opened from. The `from` search param names the origin, so the trail and
 * the back link survive a reload, a new tab and a pasted link; the exact address the user left
 * (its filters and page) travels in the history state as `originHref`.
 */
export const ORIGIN_KEYS = [
  "videos",
  "review",
  "missed",
  "production",
  "calendar",
  "overview",
  "analytics",
  "series",
  "analytics-series",
  "skill",
  "portfolio",
  "project",
] as const;
export type OriginKey = (typeof ORIGIN_KEYS)[number];

/** The origins that name one thing: a series, a skill or a studio project. */
type NamedOriginKey = "series" | "analytics-series" | "skill" | "project";
const NAMED_KEYS: ReadonlySet<string> = new Set<NamedOriginKey>([
  "series",
  "analytics-series",
  "skill",
  "project",
]);

export type Origin =
  | { key: Exclude<OriginKey, NamedOriginKey> }
  | { key: NamedOriginKey; id: string };

/** The fallback when a page was opened from nowhere in particular (the palette, an old link). */
export const DEFAULT_ORIGIN: Origin = { key: "videos" };

function validId(key: NamedOriginKey, id: string): boolean {
  return key === "skill" ? SKILL_NAME_RE.test(id) : IdSchema.safeParse(id).success;
}

/** `review`, `series.<uuid>`, `skill.<name>`; null when unknown or malformed. */
export function parseOrigin(value: string | undefined | null): Origin | null {
  if (!value) return null;
  const dot = value.indexOf(".");
  const key = dot === -1 ? value : value.slice(0, dot);
  if (!(ORIGIN_KEYS as readonly string[]).includes(key)) return null;
  if (NAMED_KEYS.has(key)) {
    const id = dot === -1 ? "" : value.slice(dot + 1);
    return validId(key as NamedOriginKey, id) ? { key: key as NamedOriginKey, id } : null;
  }
  return dot === -1 ? { key: key as Exclude<OriginKey, NamedOriginKey> } : null;
}

/** The `from` value for an origin; undefined for the fallback (the Library), so its links stay plain. */
export function originParam(origin: Origin): string | undefined {
  if (origin.key === "videos") return undefined;
  return "id" in origin ? `${origin.key}.${origin.id}` : origin.key;
}

/** `from` in a detail page's address. Unknown and malformed values are dropped, not fatal. */
export const OriginParamSchema = z
  .string()
  .max(160)
  .refine((value) => parseOrigin(value) !== null)
  .optional()
  .catch(undefined);

/** One crumb of an origin: a parent of the detail page in the trail. */
export interface OriginCrumb {
  id: string;
  label: ReactNode;
  href: string;
}

const PLAIN_LABELS = {
  videos: "Library",
  review: "Review",
  missed: "Review",
  production: "Production",
  calendar: "Calendar",
  analytics: "Analytics",
} as const;

/** The crumbs of an origin, without the `originHref` applied. */
function plainCrumbs(origin: Origin, workspaceSlug: string): OriginCrumb[] {
  const w = `/w/${encodeURIComponent(workspaceSlug)}`;
  const crumb = (label: ReactNode, href: string): OriginCrumb => ({
    id: `origin:${href}`,
    label,
    href,
  });
  switch (origin.key) {
    case "videos":
      return [crumb(PLAIN_LABELS.videos, `${w}/library`)];
    case "review":
      return [crumb(PLAIN_LABELS.review, `${w}/review`)];
    case "missed":
      return [crumb(PLAIN_LABELS.missed, `${w}/review?tab=missed`)];
    case "production":
      return [crumb(PLAIN_LABELS.production, `${w}/production`)];
    case "calendar":
      return [crumb(PLAIN_LABELS.calendar, `${w}/calendar`)];
    case "analytics":
      return [crumb(PLAIN_LABELS.analytics, `${w}/analytics`)];
    case "series":
      return [
        crumb("Series", `${w}/series`),
        crumb(createElement(SeriesCrumb, { id: origin.id }), `${w}/series/${origin.id}`),
      ];
    case "analytics-series":
      return [
        crumb(PLAIN_LABELS.analytics, `${w}/analytics`),
        crumb(createElement(SeriesCrumb, { id: origin.id }), `${w}/analytics/series/${origin.id}`),
      ];
    case "skill":
      return [
        crumb("Skills", `${w}/studio/skills`),
        crumb(origin.id, `${w}/studio/skills/${encodeURIComponent(origin.id)}`),
      ];
    case "project":
      return [
        crumb("Projects", `${w}/studio/projects`),
        crumb(createElement(ProjectCrumb, { id: origin.id }), `${w}/studio/projects/${origin.id}`),
      ];
    case "overview":
    case "portfolio":
      return [];
  }
}

const BASE = "http://origin.invalid";

function pathnameOf(href: string): string | null {
  if (!href.startsWith("/") || href.startsWith("//")) return null;
  try {
    const url = new URL(href, BASE);
    return url.origin === BASE ? url.pathname : null;
  } catch {
    return null;
  }
}

/**
 * `originHref` when it is an address of the given crumb (same pathname), so a list opens with the
 * filters and page it had; else the crumb's plain address.
 */
function withOriginHref(plain: string, originHref: string | undefined): string {
  if (originHref === undefined) return plain;
  const path = pathnameOf(originHref);
  return path !== null && path === pathnameOf(plain) ? originHref : plain;
}

/**
 * The crumbs before a detail page's own crumb when it was opened from `origin`. `originHref`
 * replaces the last crumb's address only when its pathname is that crumb's.
 */
export function originCrumbs(
  origin: Origin,
  workspaceSlug: string,
  originHref?: string,
): OriginCrumb[] {
  const crumbs = plainCrumbs(origin, workspaceSlug);
  const last = crumbs.at(-1);
  if (last === undefined) return crumbs;
  return [...crumbs.slice(0, -1), { ...last, href: withOriginHref(last.href, originHref) }];
}

/** Where the back link of a detail page leads: the origin's last crumb, or the workspace or portfolio. */
export interface OriginBack {
  /** "Review", "Library", the series' name, "Overview", "All workspaces". */
  label: ReactNode;
  href: string;
}

/** The back link for a page opened from `origin` (`originHref` applied as in `originCrumbs`). */
export function originBack(origin: Origin, workspaceSlug: string, originHref?: string): OriginBack {
  if (origin.key === "overview") {
    const plain = `/w/${encodeURIComponent(workspaceSlug)}`;
    return { label: "Overview", href: withOriginHref(plain, originHref) };
  }
  if (origin.key === "portfolio") {
    return { label: "All workspaces", href: withOriginHref("/workspaces", originHref) };
  }
  // Every other origin has at least one crumb.
  const last = originCrumbs(origin, workspaceSlug, originHref).at(-1);
  return last
    ? { label: last.label, href: last.href }
    : { label: PLAIN_LABELS.videos, href: `/w/${encodeURIComponent(workspaceSlug)}/library` };
}
