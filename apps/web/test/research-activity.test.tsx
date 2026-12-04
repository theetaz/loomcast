import { STUDIO_ERROR_KINDS, STUDIO_WAIT_REASONS } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { taskFailureText, taskWaitView } from "@/features/research/activity/task-words";
import { renderApp } from "./support/render";
import { researchBase, researchSetup } from "./support/research";

const NOW = "2026-12-04T12:00:00.000Z";
const ACTIVITY = `${researchBase}/activity`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

async function tasksTable() {
  return screen.findByRole("table", { name: "Research tasks" });
}

function rowOf(table: HTMLElement, id: string) {
  return within(table)
    .getAllByRole("row")
    .find((row) => row.dataset.taskId === id) as HTMLElement;
}

describe("research activity", () => {
  it("says why each queued task waits, in the run row's words", async () => {
    const { db, seed } = researchSetup();
    renderApp(ACTIVITY, db);
    const table = await tasksTable();
    const context = { agentOnline: true, onlineMacs: 1, platform: "tiktok" };
    for (const reason of STUDIO_WAIT_REASONS) {
      const task = seed.tasks.waiting[reason];
      const row = rowOf(table, task.id);
      expect(row.querySelector("[data-wait]")).toHaveAttribute("data-wait", reason);
      expect(row).toHaveTextContent(taskWaitView(task, context).text);
    }
    expect(rowOf(table, seed.tasks.waiting.no_agent.id)).toHaveTextContent(
      "No studio Mac is online. It starts when one connects.",
    );
    expect(rowOf(table, seed.tasks.waiting.backoff.id)).toHaveTextContent(
      /^.*TikTok asked us to slow down\. Tries again at \d\d:\d\d \(attempt 2 of \d\)\./,
    );
    expect(
      within(rowOf(table, seed.tasks.waiting.backoff.id)).getByRole("button", {
        name: `Try ${seed.tasks.waiting.backoff.label} now`,
      }),
    ).toBeVisible();
  });

  it("says what each error kind means, with the Mac that ran it", async () => {
    const { db, seed } = researchSetup();
    renderApp(ACTIVITY, db);
    const table = await tasksTable();
    for (const kind of STUDIO_ERROR_KINDS) {
      const task = seed.tasks.failed[kind];
      const row = rowOf(table, task.id);
      expect(row).toHaveTextContent(taskFailureText(task, "tiktok"));
      expect(within(row).getByText(kind, { selector: "code" })).toBeVisible();
      expect(within(row).getByRole("button", { name: "Mac mini" })).toBeVisible();
    }
    expect(rowOf(table, seed.tasks.failed.login_required.id)).toHaveTextContent(
      "This post needs a login. Loomcast never uses your accounts.",
    );
    expect(rowOf(table, seed.tasks.failed.engine_missing.id)).toHaveTextContent(
      "Mac mini is missing the breakdown engine (cm analyze setup).",
    );
  });

  it("shows running tasks with progress, and finished ones with warnings", async () => {
    const { db, seed } = researchSetup();
    renderApp(ACTIVITY, db);
    const table = await tasksTable();
    const listing = rowOf(table, seed.tasks.listRunning.id);
    expect(listing).toHaveTextContent("Running · list 80/120");
    expect(within(listing).getByRole("link", { name: "@mildly.elsewhere (TikTok)" })).toBeVisible();
    expect(rowOf(table, seed.tasks.extractRunning.id)).toHaveTextContent(
      "Running · signature · 62%",
    );
    expect(rowOf(table, seed.tasks.succeededWithWarning.id)).toHaveTextContent(
      "Done2 warnings: The workspace is over its frames budget.",
    );
    expect(rowOf(table, seed.tasks.cancelled.id)).toHaveTextContent("Cancelled");
    // The Studio Macs strip sits above the table.
    expect(await screen.findByRole("list", { name: "Studio Macs" })).toBeVisible();
  });

  it("filters by status and kind", async () => {
    const { db, seed } = researchSetup();
    const { user } = renderApp(ACTIVITY, db);
    await tasksTable();
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Failed" }));
    await waitFor(async () =>
      expect(within(await tasksTable()).getAllByRole("row")).toHaveLength(
        STUDIO_ERROR_KINDS.length + 1,
      ),
    );
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "All" }));
    await user.click(screen.getByRole("combobox", { name: "Kind" }));
    await user.click(await screen.findByRole("option", { name: "Listing" }));
    await waitFor(async () => {
      const ids = within(await tasksTable())
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.dataset.taskId);
      expect(ids.sort()).toEqual([seed.tasks.listRunning.id, seed.tasks.cancelled.id].sort());
    });
  });

  it("cancels a running task and retries a backed-off one now", async () => {
    const { db, seed, store } = researchSetup();
    const { user } = renderApp(ACTIVITY, db);
    const table = await tasksTable();
    await user.click(
      within(rowOf(table, seed.tasks.extractRunning.id)).getByRole("button", {
        name: `Cancel ${seed.tasks.extractRunning.label}`,
      }),
    );
    await waitFor(() =>
      expect(store.tasks.find((task) => task.id === seed.tasks.extractRunning.id)?.status).toBe(
        "cancelled",
      ),
    );
    await user.click(
      within(rowOf(await tasksTable(), seed.tasks.waiting.backoff.id)).getByRole("button", {
        name: /^Try .* now$/,
      }),
    );
    await waitFor(() =>
      expect(
        store.tasks.find((task) => task.id === seed.tasks.waiting.backoff.id)?.wait?.reason,
      ).toBe("busy"),
    );
  });

  it("explains an empty activity", async () => {
    const { db } = researchSetup({ empty: true });
    renderApp(ACTIVITY, db);
    expect(await screen.findByText("No research tasks yet")).toBeVisible();
  });
});
