import type { ContentItem } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { deadlineOf } from "@/features/review-queue/deadline";
import { compareQueue } from "@/features/review-queue/queries";
import { at } from "./support/library";

// The Review page itself is tested in `approvals.test.tsx`.

describe("queue order and deadlines", () => {
  const item = (id: string, targetAt: string | null, updatedAt: string) =>
    ({ id, targetAt, updatedAt }) as ContentItem;

  it("sorts by target (nulls last), then by the longest wait", () => {
    const sorted = [
      item("a", null, at(5)),
      item("b", "2026-10-20T09:00:00.000Z", at(9)),
      item("c", null, at(1)),
      item("d", "2026-10-15T09:00:00.000Z", at(3)),
      item("e", "2026-10-15T09:00:00.000Z", at(2)),
    ].sort(compareQueue);
    expect(sorted.map((entry) => entry.id)).toEqual(["e", "d", "b", "c", "a"]);
  });

  it("colours the deadline by how close it is", () => {
    const now = Date.parse("2026-10-13T12:00:00.000Z");
    expect(deadlineOf("2026-10-13T09:00:00.000Z", now)).toMatchObject({
      label: "3h late",
      tone: "red",
    });
    expect(deadlineOf("2026-10-13T17:00:00.000Z", now)).toMatchObject({
      label: "Due in 5h",
      tone: "amber",
    });
    expect(deadlineOf("2026-10-15T12:00:00.000Z", now)).toMatchObject({
      label: "Due in 2d",
      tone: "blue",
    });
    expect(deadlineOf("2026-10-21T12:00:00.000Z", now)).toMatchObject({
      label: "Due Oct 21",
      tone: "gray",
    });
    expect(deadlineOf(null, now)).toMatchObject({ label: "No date", tone: "gray" });
  });
});
