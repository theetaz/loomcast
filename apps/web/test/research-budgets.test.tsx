import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { framesText, overBudgetLines, usageMeters } from "@/features/research/settings/usage-words";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { researchBase, researchSetup } from "./support/research";

const GiB = 1024 ** 3;

describe("budget words", () => {
  it("words each meter and what a full budget means", () => {
    const { seed } = researchSetup();
    expect(usageMeters(seed.usage).map((meter) => `${meter.label} ${meter.text}`)).toEqual([
      "Listings today 12 of 60",
      "Extractions today 38 of 150",
      "Frames 0.7 of 2 GB",
      "Pages 12 of 100",
    ]);
    expect(overBudgetLines(seed.usage)).toEqual([]);
    const over = overBudgetLines(seed.usageOverBudget);
    expect(over).toHaveLength(3);
    expect(over[1]).toMatch(
      /^Today's extractions are used up \(150 of 150\)\. New ones wait until \d\d:\d\d\.$/,
    );
    expect(over[2]).toBe(
      "Frames are over their budget (2 of 2 GB): new keyframe sprites are refused; covers are still kept.",
    );
    expect(framesText(40 * 1024 * 1024, 2 * GiB)).toBe("40 MB of 2.0 GB");
  });
});

describe("budgets and storage", () => {
  it("shows today's budgets on Activity and changes the daily caps", async () => {
    const { db, workspace, store } = researchSetup();
    const requests = recordRequests();
    const { user } = renderApp(`${researchBase}/activity`, db);
    const budgets = await screen.findByRole("list", { name: "Budgets" });
    expect(
      within(budgets)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Listings today12 of 60",
      "Extractions today38 of 150",
      "Frames0.7 of 2 GBCovers and keyframe sprites; videos are never kept.",
      "Pages12 of 100",
    ]);

    await user.click(screen.getByRole("button", { name: "Change budgets" }));
    const dialog = await screen.findByRole("dialog", { name: "Budgets" });
    const extractions = within(dialog).getByLabelText("Extractions a day");
    await user.clear(extractions);
    await user.type(extractions, "600");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Extractions a day go from 1 to 500.",
    );
    await user.clear(extractions);
    await user.type(extractions, "200");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(requests.find((request) => request.method === "PATCH")?.body).toEqual({
      listingsPerDay: 60,
      extractionsPerDay: 200,
      metricsRefreshMinutes: 60,
      metricsWindowDays: 30,
    });
    expect(store.usage.get(workspace.id)?.limits.extractionsPerDay).toBe(200);
    expect(await within(budgets).findByText("38 of 200")).toBeVisible();
  });

  it("warns on every tab when a budget is used up, and frees frames", async () => {
    const { db, workspace, seed, store } = researchSetup();
    store.usage.set(workspace.id, seed.usageOverBudget);
    const { user } = renderApp(researchBase, db);
    const banner = await screen.findByRole("status");
    expect(banner).toHaveAttribute("data-slot", "over-budget");
    expect(banner).toHaveTextContent("Today's listings are used up (60 of 60).");
    expect(banner).toHaveTextContent("covers are still kept");

    await user.click(within(banner).getByRole("button", { name: "Drop oldest sprites" }));
    expect(await screen.findByText(/^Freed /)).toBeVisible();
    const usage = store.usage.get(workspace.id);
    expect(usage && usage.framesBytes < usage.limits.framesBytes).toBe(true);
    await waitFor(() =>
      expect(screen.getByRole("status")).not.toHaveTextContent("Frames are over"),
    );
  });

  it("shows no banner within budget", async () => {
    const { db } = researchSetup();
    renderApp(`${researchBase}/pages`, db);
    await screen.findByRole("table", { name: "Research pages" });
    expect(document.querySelector("[data-slot='over-budget']")).toBeNull();
  });
});
