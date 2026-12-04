import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { nicheSummary, requestOf, splitWords, wordsError } from "@/features/research/niche/words";
import { mockEmptyNiche } from "@/mocks/research";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { researchBase, researchSetup } from "./support/research";

describe("niche words", () => {
  it("splits lists at commas and new lines and checks them", () => {
    expect(splitWords(" engines, aircraft ,,\ntunnels ")).toEqual([
      "engines",
      "aircraft",
      "tunnels",
    ]);
    expect(wordsError("topics", ["a", "b"])).toBeNull();
    expect(
      wordsError(
        "topics",
        Array.from({ length: 21 }, (_, i) => `t${i}`),
      ),
    ).toBe("Keep it to 20; this has 21.");
    expect(wordsError("keywords", ["Engines", "engines"])).toBe('"engines" is in the list twice.');
    expect(wordsError("topics", ["x".repeat(81)])).toMatch(/longer than 80 characters/);
    expect(
      requestOf({ statement: " ", keywords: "a, b", topics: "", audience: "", exclusions: "c" }),
    ).toEqual({
      statement: null,
      keywords: ["a", "b"],
      topics: [],
      audience: null,
      exclusions: ["c"],
    });
  });

  it("sums up the niche on one line", () => {
    const niche = {
      ...mockEmptyNiche("w"),
      statement: "3D explainers",
      topics: ["engines", "aircraft"],
    };
    expect(nicheSummary(niche)).toBe("Niche: 3D explainers · topics: engines, aircraft");
  });
});

describe("niche line and dialog", () => {
  it("shows the niche under the title and edits it", async () => {
    const { db, workspace, store } = researchSetup();
    const requests = recordRequests();
    const { user } = renderApp(researchBase, db);

    expect(
      await screen.findByText(
        "Niche: 3D explainers of how machines work · topics: engines, aircraft, tunnels, weapons",
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Edit the niche" }));
    const dialog = await screen.findByRole("dialog", { name: "Your niche" });
    expect(within(dialog).getByLabelText("Niche")).toHaveValue(
      "3D explainers of how machines work",
    );
    expect(within(dialog).getByLabelText("Topics")).toHaveValue(
      "engines, aircraft, tunnels, weapons",
    );
    expect(within(dialog).getAllByText("4 of 20")[0]).toBeVisible();

    const topics = within(dialog).getByLabelText("Topics");
    await user.clear(topics);
    await user.type(topics, "engines, bridges");
    await user.click(within(dialog).getByRole("button", { name: "Save niche" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(
      await screen.findByText(
        "Niche: 3D explainers of how machines work · topics: engines, bridges",
      ),
    ).toBeVisible();
    const put = requests.find((request) => request.method === "PUT");
    expect(put?.body).toMatchObject({ topics: ["engines", "bridges"], exclusions: ["unboxing"] });
    expect(store.niches.get(workspace.id)?.topics).toEqual(["engines", "bridges"]);
  });

  it("refuses a list that is too long, at the field", async () => {
    const { db } = researchSetup();
    const requests = recordRequests();
    const { user } = renderApp(researchBase, db);
    await user.click(await screen.findByRole("button", { name: "Edit the niche" }));
    const dialog = await screen.findByRole("dialog", { name: "Your niche" });
    const keywords = within(dialog).getByLabelText("Keywords");
    await user.clear(keywords);
    await user.type(keywords, Array.from({ length: 21 }, (_, i) => `k${i}`).join(", "));
    expect(within(dialog).getByText("21 of 20")).toHaveClass("text-destructive");
    await user.click(within(dialog).getByRole("button", { name: "Save niche" }));

    expect(within(dialog).getByText("Keep it to 20; this has 21.")).toBeVisible();
    expect(keywords).toHaveAttribute("aria-invalid", "true");
    expect(keywords).toHaveFocus();
    expect(requests.some((request) => request.method === "PUT")).toBe(false);
  });

  it("invites a workspace without a niche to name it", async () => {
    const { db } = researchSetup({ empty: true });
    renderApp(researchBase, db);
    expect(
      await screen.findByText("Name your niche, so relevance has something to measure."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Set the niche" })).toBeVisible();
  });
});
