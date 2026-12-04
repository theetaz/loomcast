import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZONE_POINTS } from "@/features/clocks/data/points.gen";
import { BORDERS_PATH, LAND_PATH } from "@/features/clocks/data/world.gen";
import { ZONE_COUNTRY, ZONE_LINKS } from "@/features/clocks/data/zones.gen";
import {
  HIT_RADIUS,
  MAP_WIDTH,
  mapZones,
  NEAREST_LIMIT,
  nearestZones,
  nightPath,
  project,
  zonePoint,
} from "@/features/clocks/map";
import {
  canonicalZone,
  clockDateTime,
  clockLabel,
  countryName,
  dayShift,
  differenceText,
  flagEmoji,
  formatClockTime,
  formatOffset,
  offsetMinutes,
  resolveClocks,
  savedZones,
  searchClockZones,
  zoneCountry,
} from "@/features/clocks/model";
import { timeZones } from "@/features/formats/cadence";
import { inlineClocks } from "@/features/shell/TopbarClocks";
import { useMinute } from "@/lib/use-minute";

/** 4 Dec 2026, 14:12 UTC: 19:42 in Colombo, 09:12 in New York, 03:12 next day in Auckland. */
const DECEMBER = Date.UTC(2026, 11, 4, 14, 12);
/** 4 Jun 2026, 12:00 UTC: Europe is on summer time, Colombo never changes. */
const JUNE = Date.UTC(2026, 5, 4, 12, 0);

describe("zone names", () => {
  it("maps old names to the zone.tab name and keeps zones that have their own", () => {
    expect(canonicalZone("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(canonicalZone("Asia/Saigon")).toBe("Asia/Ho_Chi_Minh");
    expect(canonicalZone("Europe/Kiev")).toBe("Europe/Kyiv");
    expect(canonicalZone("Europe/Amsterdam")).toBe("Europe/Amsterdam");
    expect(canonicalZone("Etc/UTC")).toBe("UTC");
    expect(canonicalZone("Asia/Colombo")).toBe("Asia/Colombo");
  });

  it("labels clocks by city, UTC, or a UTC offset for Etc/GMT zones", () => {
    expect(clockLabel("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    expect(clockLabel("Asia/Calcutta")).toBe("Kolkata");
    expect(clockLabel("UTC")).toBe("UTC");
    expect(clockLabel("Etc/GMT+5")).toBe("UTC−5");
    expect(clockLabel("Etc/GMT-3")).toBe("UTC+3");
  });

  it("knows each zone's country and flag", () => {
    expect(zoneCountry("Asia/Colombo")).toBe("LK");
    expect(zoneCountry("Asia/Calcutta")).toBe("IN");
    expect(zoneCountry("UTC")).toBeNull();
    expect(countryName("LK")).toBe("Sri Lanka");
    expect(flagEmoji("LK")).toBe("🇱🇰");
  });

  it("covers every zone the browser lists", () => {
    const missing = timeZones().filter((zone) => zone !== "UTC" && zoneCountry(zone) === null);
    expect(missing).toEqual([]);
  });
});

describe("times and offsets", () => {
  it("formats offsets with a real minus sign and minutes only when needed", () => {
    expect(formatOffset(0)).toBe("UTC");
    expect(formatOffset(330)).toBe("UTC+5:30");
    expect(formatOffset(-240)).toBe("UTC−4");
    expect(formatOffset(345)).toBe("UTC+5:45");
    expect(formatOffset(-210)).toBe("UTC−3:30");
  });

  it("reads offsets, and null for a zone the browser does not know", () => {
    expect(offsetMinutes("Asia/Colombo", DECEMBER)).toBe(330);
    expect(offsetMinutes("Europe/London", JUNE)).toBe(60);
    expect(offsetMinutes("Mars/Olympus_Mons", DECEMBER)).toBeNull();
  });

  it("shows 24-hour times and an ISO date-time with the offset", () => {
    expect(formatClockTime("Asia/Colombo", DECEMBER)).toBe("19:42");
    expect(formatClockTime("America/New_York", DECEMBER)).toBe("09:12");
    expect(clockDateTime("Asia/Colombo", DECEMBER)).toBe("2026-12-04T19:42+05:30");
    expect(clockDateTime("America/New_York", DECEMBER)).toBe("2026-12-04T09:12-05:00");
  });

  it("tells the day apart across the date line", () => {
    expect(dayShift("Pacific/Auckland", "America/Los_Angeles", DECEMBER)).toBe(1);
    expect(dayShift("America/Los_Angeles", "Pacific/Auckland", DECEMBER)).toBe(-1);
    expect(dayShift("Europe/London", "Asia/Colombo", DECEMBER)).toBe(0);
  });

  it("says how far ahead or behind a zone is", () => {
    expect(differenceText("Asia/Tokyo", "Asia/Colombo", DECEMBER)).toBe("3 h 30 min ahead of you");
    expect(differenceText("America/New_York", "Asia/Colombo", DECEMBER)).toBe(
      "10 h 30 min behind you",
    );
    expect(differenceText("Asia/Kolkata", "Asia/Colombo", DECEMBER)).toBe("same time as you");
  });
});

describe("resolveClocks", () => {
  const zones = (clocks: ReturnType<typeof resolveClocks>) => clocks.map((clock) => clock.zone);

  it("orders the workspace, local time, then the added zones", () => {
    const clocks = resolveClocks({
      workspaceZone: "America/New_York",
      localZone: "Asia/Colombo",
      extras: ["Europe/London", "Asia/Tokyo"],
      at: DECEMBER,
    });
    expect(zones(clocks)).toEqual([
      "America/New_York",
      "Asia/Colombo",
      "Europe/London",
      "Asia/Tokyo",
    ]);
    expect(clocks.map((clock) => clock.roles)).toEqual([["workspace"], ["local"], [], []]);
  });

  it("merges the workspace into local time on the same zone", () => {
    const clocks = resolveClocks({
      workspaceZone: "Asia/Colombo",
      localZone: "Asia/Colombo",
      extras: [],
      at: DECEMBER,
    });
    expect(clocks).toEqual([
      { zone: "Asia/Colombo", roles: ["local", "workspace"], also: [], known: true },
    ]);
  });

  it("merges two zones that show the same time, under the local name", () => {
    const clocks = resolveClocks({
      workspaceZone: "Asia/Kolkata",
      localZone: "Asia/Colombo",
      extras: [],
      at: DECEMBER,
    });
    expect(clocks).toEqual([
      { zone: "Asia/Colombo", roles: ["local", "workspace"], also: ["Asia/Kolkata"], known: true },
    ]);
  });

  it("splits them again when only one observes daylight saving", () => {
    const input = { workspaceZone: "Europe/London", localZone: "UTC", extras: [] };
    expect(zones(resolveClocks({ ...input, at: DECEMBER }))).toEqual(["UTC"]);
    expect(zones(resolveClocks({ ...input, at: JUNE }))).toEqual(["Europe/London", "UTC"]);
  });

  it("drops an added zone equal to local, the workspace or an earlier one, under any name", () => {
    const clocks = resolveClocks({
      workspaceZone: "America/New_York",
      localZone: "Asia/Kolkata",
      extras: ["Asia/Calcutta", "America/New_York", "Asia/Tokyo", "Asia/Tokyo"],
      at: DECEMBER,
    });
    expect(zones(clocks)).toEqual(["America/New_York", "Asia/Kolkata", "Asia/Tokyo"]);
  });

  it("keeps an added zone that only shares an offset", () => {
    const clocks = resolveClocks({
      workspaceZone: null,
      localZone: "Europe/Lisbon",
      extras: ["Europe/London"],
      at: DECEMBER,
    });
    expect(zones(clocks)).toEqual(["Europe/Lisbon", "Europe/London"]);
  });

  it("has no workspace clock outside a workspace and flags unknown zones", () => {
    const clocks = resolveClocks({
      workspaceZone: null,
      localZone: "Asia/Colombo",
      extras: ["Mars/Olympus_Mons"],
      at: DECEMBER,
    });
    expect(clocks.map((clock) => [clock.zone, clock.roles, clock.known])).toEqual([
      ["Asia/Colombo", ["local"], true],
      ["Mars/Olympus_Mons", [], false],
    ]);
  });

  it("lists every saved zone and why a repeat shows no clock", () => {
    const extras = ["Asia/Tokyo", "Asia/Colombo", "UTC", "Asia/Tokyo"];
    const clocks = resolveClocks({
      workspaceZone: "Etc/UTC",
      localZone: "Asia/Colombo",
      extras,
      at: DECEMBER,
    });
    expect(savedZones(extras, clocks).map((entry) => entry.duplicateOf)).toEqual([
      null,
      "local",
      "workspace",
      "added",
    ]);
  });
});

describe("searchClockZones", () => {
  it("finds cities first, then zones by country name", () => {
    const list = timeZones();
    expect(searchClockZones("colombo", list)[0]).toBe("Asia/Colombo");
    expect(searchClockZones("sri lanka", list)).toContain("Asia/Colombo");
    const american = searchClockZones("united states", list);
    expect(american).toContain("America/New_York");
    expect(american).toContain("America/Los_Angeles");
    expect(american).not.toContain("Europe/London");
  });
});

describe("the map", () => {
  it("projects known places where the generated land is", () => {
    expect(project(0, -180)).toEqual({ x: 0, y: (84 / 144) * 400 });
    const colombo = zonePoint("Asia/Colombo");
    expect(colombo?.x).toBeCloseTo(((79.85 + 180) / 360) * MAP_WIDTH, 0);
    expect(colombo?.y).toBeCloseTo(((84 - 6.93) / 144) * 400, 0);
    expect(zonePoint("Pacific/Honolulu")?.x).toBeCloseTo(((-157.86 + 180) / 360) * MAP_WIDTH, 0);
    expect(zonePoint("Pacific/Auckland")?.x).toBeGreaterThan(980);
  });

  it("leaves out the Antarctic stations and zones without a place", () => {
    expect(zonePoint("Antarctica/McMurdo")).toBeNull();
    expect(zonePoint("UTC")).toBeNull();
    expect(mapZones().every((zone) => zone.lat >= -60)).toBe(true);
  });

  it("finds the nearest zones within the hit radius, nearest first", () => {
    const width = 1000;
    const colombo = zonePoint("Asia/Colombo");
    if (!colombo) throw new Error("no Colombo");
    expect(
      nearestZones(colombo.x + 3, colombo.y, width, HIT_RADIUS.mouse).map((z) => z.zone),
    ).toEqual(["Asia/Colombo"]);
    // The middle of the Pacific has no zone nearby.
    const ocean = project(-30, -140);
    expect(nearestZones(ocean.x, ocean.y, width, HIT_RADIUS.mouse)).toEqual([]);
    // Central Europe is crowded: several, capped, nearest first.
    const zurich = zonePoint("Europe/Zurich");
    if (!zurich) throw new Error("no Zurich");
    const crowd = nearestZones(zurich.x, zurich.y, width, HIT_RADIUS.mouse);
    expect(crowd[0]?.zone).toBe("Europe/Zurich");
    expect(crowd.length).toBeGreaterThan(1);
    expect(crowd.length).toBeLessThanOrEqual(NEAREST_LIMIT);
    const small = 400;
    const scale = small / MAP_WIDTH;
    expect(
      nearestZones(zurich.x * scale, zurich.y * scale, small, HIT_RADIUS.touch).length,
    ).toBeGreaterThanOrEqual(
      nearestZones(zurich.x * scale, zurich.y * scale, small, HIT_RADIUS.mouse).length,
    );
  });

  it("shades night at the bottom in June and the top in December, never NaN", () => {
    expect(nightPath(JUNE)).toMatch(/L1000 410L0 410Z$/);
    expect(nightPath(DECEMBER)).toMatch(/L1000 -10L0 -10Z$/);
    expect(nightPath(Date.UTC(2026, 2, 20, 12))).not.toContain("NaN");
    expect(nightPath(Date.UTC(2026, 8, 23, 0))).not.toContain("NaN");
  });
});

describe("generated data", () => {
  it("has a country for every point and no link away from a zone.tab name", () => {
    for (const [zone] of ZONE_POINTS) expect(ZONE_COUNTRY[zone]).toBeDefined();
    for (const source of Object.keys(ZONE_LINKS)) expect(ZONE_COUNTRY[source]).toBeUndefined();
  });

  it("keeps the map within its size budget", () => {
    expect(LAND_PATH.length + BORDERS_PATH.length).toBeLessThan(80_000);
  });
});

describe("inlineClocks", () => {
  it("fits more clocks as the bar widens", () => {
    expect(inlineClocks(390)).toEqual({ count: 1, compact: true });
    expect(inlineClocks(516)).toEqual({ count: 2, compact: true });
    expect(inlineClocks(772)).toEqual({ count: 2, compact: false });
    expect(inlineClocks(1028)).toEqual({ count: 3, compact: false });
    expect(inlineClocks(1188)).toEqual({ count: 4, compact: false });
    expect(inlineClocks(1500)).toEqual({ count: 5, compact: false });
    expect(inlineClocks(1668).count).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("useMinute", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ticks as each minute starts and stops with no subscribers", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 4, 14, 12, 40));
    const { result, unmount } = renderHook(() => useMinute());
    const first = result.current;
    act(() => {
      vi.advanceTimersByTime(19_000);
    });
    expect(result.current).toBe(first);
    act(() => {
      vi.advanceTimersByTime(1_100);
    });
    expect(new Date(result.current).getUTCMinutes()).toBe(13);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
