import { afterEach, describe, expect, it } from "vitest";
import { readCount, writeCount } from "@/lib/remembered-count";

afterEach(() => window.localStorage.clear());

describe("remembered list lengths", () => {
  it("falls back on a first visit and returns the length stored last time", () => {
    expect(readCount("sidebar-channels.w1", 2)).toBe(2);
    writeCount("sidebar-channels.w1", 5);
    expect(readCount("sidebar-channels.w1", 2)).toBe(5);
    expect(readCount("sidebar-channels.w2", 2)).toBe(2);
  });

  it("keeps zero, caps long lists and ignores what it cannot read", () => {
    writeCount("list", 0);
    expect(readCount("list", 3)).toBe(0);
    writeCount("list", 500);
    expect(readCount("list", 3)).toBe(20);
    window.localStorage.setItem("loomcast.count.list", "many");
    expect(readCount("list", 3)).toBe(3);
  });
});
