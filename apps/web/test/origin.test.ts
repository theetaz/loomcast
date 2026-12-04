import { describe, expect, it } from "vitest";
import {
  ORIGIN_KEYS,
  type Origin,
  OriginParamSchema,
  originBack,
  originCrumbs,
  originParam,
  parseOrigin,
} from "@/app/nav/origin";
import { ItemSearchSchema } from "@/features/content-item/search";

const SERIES = "00000000-0000-4000-8000-0000000000aa";

const EVERY_ORIGIN: Origin[] = ORIGIN_KEYS.map((key) => {
  if (key === "series" || key === "analytics-series" || key === "project") {
    return { key, id: SERIES };
  }
  if (key === "skill") return { key, id: "unfolded-explainer-reel" };
  return { key };
});

describe("origin params", () => {
  it("round-trips every origin but the fallback through the address", () => {
    for (const origin of EVERY_ORIGIN) {
      const param = originParam(origin);
      if (origin.key === "videos") {
        expect(param).toBeUndefined();
        continue;
      }
      expect(param).toBeDefined();
      expect(parseOrigin(param)).toEqual(origin);
    }
    expect(parseOrigin("videos")).toEqual({ key: "videos" });
    expect(originParam({ key: "series", id: SERIES })).toBe(`series.${SERIES}`);
    expect(originParam({ key: "skill", id: "cm-say" })).toBe("skill.cm-say");
  });

  it("gives null for unknown and malformed values", () => {
    for (const value of [
      undefined,
      "",
      "bogus",
      "review.extra",
      "series",
      "series.",
      "series.not-a-uuid",
      "analytics-series.123",
      "skill.Not_A_Name",
      "skill.",
      "constructor",
      "__proto__",
    ]) {
      expect(parseOrigin(value), String(value)).toBeNull();
    }
  });

  it("drops a bad `from` from the address", () => {
    expect(OriginParamSchema.parse("review")).toBe("review");
    expect(OriginParamSchema.parse("bogus")).toBeUndefined();
    expect(OriginParamSchema.parse("x".repeat(200))).toBeUndefined();
    expect(OriginParamSchema.parse(42)).toBeUndefined();
    expect(ItemSearchSchema.parse({ from: "bogus", scene: "f1" })).toEqual({ scene: "f1" });
    expect(ItemSearchSchema.parse({ from: "missed", scene: "../x" })).toEqual({ from: "missed" });
  });
});

describe("origin crumbs", () => {
  const hrefs = (origin: Origin, originHref?: string) =>
    originCrumbs(origin, "unfolded", originHref).map((crumb) => crumb.href);

  it("gives each origin's plain addresses", () => {
    expect(hrefs({ key: "videos" })).toEqual(["/w/unfolded/library"]);
    expect(hrefs({ key: "review" })).toEqual(["/w/unfolded/review"]);
    expect(hrefs({ key: "missed" })).toEqual(["/w/unfolded/review?tab=missed"]);
    expect(hrefs({ key: "production" })).toEqual(["/w/unfolded/production"]);
    expect(hrefs({ key: "calendar" })).toEqual(["/w/unfolded/calendar"]);
    expect(hrefs({ key: "analytics" })).toEqual(["/w/unfolded/analytics"]);
    expect(hrefs({ key: "overview" })).toEqual([]);
    expect(hrefs({ key: "portfolio" })).toEqual([]);
    expect(hrefs({ key: "skill", id: "cm-say" })).toEqual([
      "/w/unfolded/studio/skills",
      "/w/unfolded/studio/skills/cm-say",
    ]);
    expect(hrefs({ key: "analytics-series", id: SERIES })).toEqual([
      "/w/unfolded/analytics",
      `/w/unfolded/analytics/series/${SERIES}`,
    ]);
    expect(hrefs({ key: "project", id: SERIES })).toEqual([
      "/w/unfolded/studio/projects",
      `/w/unfolded/studio/projects/${SERIES}`,
    ]);
  });

  it("gives a series two crumbs, the series list and the series", () => {
    const crumbs = originCrumbs({ key: "series", id: SERIES }, "unfolded");
    expect(crumbs).toHaveLength(2);
    expect(crumbs[0]).toMatchObject({ label: "Series", href: "/w/unfolded/series" });
    expect(crumbs[1]?.href).toBe(`/w/unfolded/series/${SERIES}`);
    expect(new Set(crumbs.map((crumb) => crumb.id)).size).toBe(2);
  });

  it("uses originHref for the last crumb only when its path matches", () => {
    expect(hrefs({ key: "review" }, "/w/unfolded/review?page=2")).toEqual([
      "/w/unfolded/review?page=2",
    ]);
    expect(hrefs({ key: "videos" }, "/w/unfolded/library?states=script&sort=-updated")).toEqual([
      "/w/unfolded/library?states=script&sort=-updated",
    ]);
    expect(hrefs({ key: "missed" }, "/w/unfolded/review?tab=missed&page=3")).toEqual([
      "/w/unfolded/review?tab=missed&page=3",
    ]);
    // Another page, another workspace, another site: ignored.
    expect(hrefs({ key: "review" }, "/w/unfolded/library?page=2")).toEqual(["/w/unfolded/review"]);
    expect(hrefs({ key: "review" }, "/w/other/review?page=2")).toEqual(["/w/unfolded/review"]);
    expect(hrefs({ key: "review" }, "//evil.example/w/unfolded/review")).toEqual([
      "/w/unfolded/review",
    ]);
    expect(hrefs({ key: "review" }, "https://evil.example/w/unfolded/review")).toEqual([
      "/w/unfolded/review",
    ]);
    // Only the last crumb takes it.
    expect(hrefs({ key: "series", id: SERIES }, `/w/unfolded/series/${SERIES}?tab=videos`)).toEqual(
      ["/w/unfolded/series", `/w/unfolded/series/${SERIES}?tab=videos`],
    );
    expect(hrefs({ key: "series", id: SERIES }, "/w/unfolded/series?page=2")).toEqual([
      "/w/unfolded/series",
      `/w/unfolded/series/${SERIES}`,
    ]);
  });

  it("gives a back link for every origin, the workspace and portfolio included", () => {
    expect(originBack({ key: "review" }, "unfolded", "/w/unfolded/review?page=2")).toEqual({
      label: "Review",
      href: "/w/unfolded/review?page=2",
    });
    expect(originBack({ key: "videos" }, "unfolded")).toEqual({
      label: "Library",
      href: "/w/unfolded/library",
    });
    expect(originBack({ key: "overview" }, "unfolded")).toEqual({
      label: "Overview",
      href: "/w/unfolded",
    });
    expect(originBack({ key: "portfolio" }, "unfolded", "/workspaces?sort=name")).toEqual({
      label: "All workspaces",
      href: "/workspaces?sort=name",
    });
  });
});
