import { describe, expect, it } from "vitest";
import { pageForSize, pageOf, pageParam, pagingSearch, sizeParam } from "@/lib/page-search";

describe("page search params", () => {
  it("keeps the offered sizes and drops the rest", () => {
    for (const size of [10, 15, 20, 25, 50, 100]) expect(sizeParam.parse(size)).toBe(size);
    expect(sizeParam.parse(37)).toBeUndefined();
    expect(sizeParam.parse("15")).toBeUndefined();
    expect(pageParam.parse(0)).toBeUndefined();
    expect(pageParam.parse(1.5)).toBeUndefined();
    expect(pageParam.parse(3)).toBe(3);
  });

  it("fills in the page and the screen's default size", () => {
    expect(pageOf({}, 15)).toEqual({ page: 1, pageSize: 15 });
    expect(pageOf({ page: 4, size: 50 }, 15)).toEqual({ page: 4, pageSize: 50 });
  });

  it("leaves defaults out of the address", () => {
    expect(pagingSearch(1, 15, 15)).toEqual({ page: undefined, size: undefined });
    expect(pagingSearch(3, 20, 15)).toEqual({ page: 3, size: 20 });
  });

  it("keeps the same first row when the size changes", () => {
    // Rows 31–45 at 15 a page; at 10 a page row 31 is on page 4.
    expect(pageForSize(3, 15, 10)).toBe(4);
    expect(pageForSize(4, 10, 15)).toBe(3);
    expect(pageForSize(1, 15, 100)).toBe(1);
  });
});
