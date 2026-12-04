import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "src");
const ROUTE = "/w/$workspace/content/$itemId";

/**
 * Files that may name the video page's route. Every other link goes through `ItemLink` (or
 * `useItemLinkOptions`), which records where the video was opened from.
 */
const ALLOWED = new Set([
  "features/content-item/ItemLink.tsx",
  "routes/_app/w/$workspace/content/$itemId/route.tsx",
  // The cross-workspace redirect passes the search and the history state through.
  "features/content-item/ItemPage.tsx",
  // Generated from the routes.
  "routeTree.gen.ts",
  // Until the review page and the video page's back link move to `ItemLink` (workstreams B, C).
  "features/approvals/cells.tsx",
  "features/approvals/MissedList.tsx",
  "features/content-item/ReviewNav.tsx",
]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("links to the video page", () => {
  it("go through ItemLink everywhere else", () => {
    const offenders = sources(SRC)
      .map((path) => relative(SRC, path))
      .filter((path) => !ALLOWED.has(path))
      .filter((path) => readFileSync(join(SRC, path), "utf8").includes(ROUTE));
    expect(offenders).toEqual([]);
  });
});
