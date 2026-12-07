import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ProfileListingSchema } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { ListingError, listingFromCm } from "../src/research/listing-from-cm";

// Content Machine's golden listing (`cm:internal/fetch/testdata/listing.v1.json`, copied into
// `test/fixtures/`) mapped onto the contract.

const golden = (): Record<string, unknown> =>
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "listing.v1.json"), "utf8"));
const page = { platform: "tiktok", handle: "blendmaker" } as const;

describe("listingFromCm", () => {
  it("maps the golden listing onto ProfileListing v1", () => {
    const { listing, warnings } = listingFromCm(golden(), page);
    expect(ProfileListingSchema.safeParse(listing).success).toBe(true);
    expect(listing.listingVersion).toBe(1);
    expect(listing.profile).toEqual({
      platform: "tiktok",
      handle: "blendmaker",
      externalId: "6812345678901234567",
      name: "Blend Maker",
      bio: "Smoothies in 30 seconds 🥤\nNew recipe every day",
      link: "https://blendmaker.example/recipes",
      category: null,
      verified: false,
      followers: 412000,
      following: 180,
      posts: 326,
      strategy: "native:tiktok-item-list",
      limits: [],
      avatarUrl: null,
    });
    expect(listing.listed).toHaveLength(3);
    expect(listing.listed[2]).toMatchObject({ kind: "carousel", durationS: null, width: null });
    expect(warnings).toEqual([]);
  });

  it("turns empty strings into null and drops posts the contract cannot take", () => {
    const output = golden();
    const profile = output.profile as Record<string, unknown>;
    profile.strategy = "";
    profile.bio = "  ";
    profile.limits = ["12 newest posts and 12 newest reels", ""];
    const listed = output.listed as Record<string, unknown>[];
    const first = listed[0] as Record<string, unknown>;
    first.caption = "";
    first.postedAt = "not a date";
    first.views = -1;
    listed.push({ ...first }); // a repeat
    listed.push({ ...first, id: "x1", kind: "story" }); // unknown kind
    listed.push({ ...first, id: "", url: "https://www.tiktok.com/" }); // no id
    const { listing, warnings } = listingFromCm(output, page);
    expect(ProfileListingSchema.safeParse(listing).success).toBe(true);
    expect(listing.profile.strategy).toBeNull();
    expect(listing.profile.bio).toBeNull();
    expect(listing.profile.limits).toEqual(["12 newest posts and 12 newest reels"]);
    expect(listing.listed).toHaveLength(3);
    expect(listing.listed[0]).toMatchObject({ caption: null, postedAt: null, views: null });
    expect(warnings).toEqual([
      {
        code: "posts_dropped",
        message: "3 listed posts were left out: no id, link or known kind, a repeat, or past 200.",
      },
    ]);
  });

  it("passes on the thumbnail and profile picture addresses cm gives, and nothing else", () => {
    const output = golden();
    const profile = output.profile as Record<string, unknown>;
    profile.avatarUrl = "https://p16-sign-va.tiktokcdn.com/avatar.jpeg";
    const listed = output.listed as Record<string, unknown>[];
    (listed[0] as Record<string, unknown>).thumbnailUrl =
      "https://p16-sign-va.tiktokcdn.com/c.jpeg";
    (listed[1] as Record<string, unknown>).thumbnail = "javascript:alert(1)";
    const { listing } = listingFromCm(output, page);
    expect(ProfileListingSchema.safeParse(listing).success).toBe(true);
    expect(listing.profile.avatarUrl).toBe("https://p16-sign-va.tiktokcdn.com/avatar.jpeg");
    expect(listing.listed[0]?.thumbnailUrl).toBe("https://p16-sign-va.tiktokcdn.com/c.jpeg");
    expect(listing.listed[1]?.thumbnailUrl ?? null).toBeNull();
  });

  it("keeps at most 200 posts", () => {
    const output = golden();
    const first = (output.listed as Record<string, unknown>[])[0] as Record<string, unknown>;
    output.listed = Array.from({ length: 205 }, (_, index) => ({ ...first, id: `p${index}` }));
    const { listing, warnings } = listingFromCm(output, page);
    expect(listing.listed).toHaveLength(200);
    expect(warnings[0]?.message).toMatch(/^5 listed posts/);
  });

  it("refuses output that is not a listing of the task's page", () => {
    expect(() => listingFromCm({ ok: true }, page)).toThrow(ListingError);
    expect(() => listingFromCm(golden(), { platform: "youtube", handle: "blendmaker" })).toThrow(
      ListingError,
    );
    expect(() => listingFromCm({ ...golden(), listingVersion: 2 }, page)).toThrow(ListingError);
  });
});
