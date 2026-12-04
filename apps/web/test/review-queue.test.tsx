import { describe, expect, it } from "vitest";
import { deadlineOf } from "@/features/review-queue/deadline";

// The Review page itself is tested in `approvals.test.tsx`.

describe("review deadlines", () => {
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
