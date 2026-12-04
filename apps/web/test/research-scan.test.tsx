import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scanPercent, scanStepText } from "@/features/research/page/ScanControls";
import { scanLinksError } from "@/features/research/page/ScanDialog";
import { saveMockResearchPage } from "@/mocks/research-handlers";
import { recordRequests } from "./support/kb";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";
import { researchBase, researchSetup } from "./support/research";

vi.mock("@/features/research/page/polling", () => ({ SCAN_POLL_MS: 50 }));

const NOW = "2026-12-04T12:00:00.000Z";
const pagePath = (id: string) => `${researchBase}/pages/${id}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("scan words", () => {
  it("checks pasted links and words a scan's step", () => {
    expect(scanLinksError({ platform: "facebook" }, "")).toBe(
      "Paste at least one link to a Facebook post.",
    );
    expect(scanLinksError({ platform: "tiktok" }, "")).toBeNull();
    expect(scanLinksError({ platform: "tiktok" }, "https://www.tiktok.com/@a")).toBe(
      "Line 1 isn't a link to one TikTok post.",
    );
    expect(scanLinksError({ platform: "x" }, "https://x.com/a/status/123")).toBeNull();
    const scan = {
      id: "s",
      kind: "scan" as const,
      status: "extracting" as const,
      counts: { listed: 120, picked: 8, extracted: 5, failed: 0 },
      createdAt: NOW,
    };
    expect(scanStepText(scan)).toBe("Extracting 5 of 8");
    expect(scanPercent(scan)).toBe(60);
    expect(scanStepText({ ...scan, status: "listing" })).toBe("Listing");
    expect(scanPercent({ ...scan, status: "listing" })).toBeNull();
  });
});

describe("scan and refresh a page", () => {
  it("starts a scan with the defaults and shows it under the header", async () => {
    const { db, seed, store } = researchSetup();
    const requests = recordRequests();
    const { user } = renderApp(pagePath(seed.pages.youtube.id), db);
    await user.click(await screen.findByRole("button", { name: "Scan now" }));
    const dialog = await screen.findByRole("dialog", { name: "Scan @animagraffs" });
    expect(within(dialog).getByRole("combobox", { name: "Posts to extract" })).toHaveTextContent(
      "Top 8",
    );
    expect(within(dialog).getByRole("radio", { name: /^Full/ })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Start scan" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(requests.find((request) => request.path.endsWith("/scans"))?.body).toEqual({
      topN: 8,
      depth: "full",
    });
    const progress = await screen.findByRole("region", { name: "Scan of @animagraffs" });
    expect(progress).toHaveTextContent("Scan: Listing");
    expect(await within(progress).findByText("Waiting for a studio Mac")).toBeVisible();
    expect(screen.getByRole("button", { name: "Scan now" })).toBeDisabled();
    expect(store.pages.find((page) => page.id === seed.pages.youtube.id)?.activeScan?.status).toBe(
      "listing",
    );
  });

  it("says a page is already being scanned", async () => {
    const { db, seed, store } = researchSetup();
    const { user } = renderApp(pagePath(seed.pages.youtube.id), db);
    await user.click(await screen.findByRole("button", { name: "Scan now" }));
    const dialog = await screen.findByRole("dialog", { name: "Scan @animagraffs" });
    // Someone else starts a scan meanwhile.
    const page = store.pages.find((entry) => entry.id === seed.pages.youtube.id);
    const running = seed.pages.tiktok.activeScan;
    if (page && running) page.activeScan = { ...running, status: "listing" };
    await user.click(within(dialog).getByRole("button", { name: "Start scan" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This page is already being scanned. Wait for it to finish, or cancel it first.",
    );
  });

  it("asks a Facebook page for links", async () => {
    const { db, seed } = researchSetup();
    const { user } = renderApp(pagePath(seed.pages.facebookManual.id), db);
    expect(
      await screen.findByText(/Facebook doesn't let Loomcast list a page's posts/),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Scan now" }));
    const dialog = await screen.findByRole("dialog", { name: "Scan @realengineering" });
    expect(within(dialog).queryByRole("combobox", { name: "Posts to extract" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Start scan" }));
    expect(within(dialog).getByText("Paste at least one link to a Facebook post.")).toBeVisible();
    expect(within(dialog).getByLabelText(/Post links/)).toHaveFocus();
  });

  it("follows the running scan with its Mac and cancels it", async () => {
    const { db, seed, store } = researchSetup();
    const { user } = renderApp(pagePath(seed.pages.tiktok.id), db);
    const progress = await screen.findByRole("region", { name: "Scan of @mildly.elsewhere" });
    expect(progress).toHaveTextContent("Scan: Extracting 5 of 8");
    expect(within(progress).getByRole("progressbar", { name: "Scan progress" })).toHaveAttribute(
      "aria-valuenow",
      "60",
    );
    expect(await within(progress).findByRole("button", { name: "Mac mini" })).toBeVisible();

    await user.click(within(progress).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: /^Scan of/ })).not.toBeInTheDocument(),
    );
    expect(store.scans.find((scan) => scan.id === seed.scans.active.id)?.status).toBe("cancelled");
    expect(store.tasks.find((task) => task.id === seed.tasks.listRunning.id)?.status).toBe(
      "cancelled",
    );
  });

  it("refreshes now from the menu and changes the cadence", async () => {
    const { db, seed, store } = researchSetup();
    const { user } = renderApp(pagePath(seed.pages.youtube.id), db);
    await user.click(await screen.findByRole("button", { name: "Refresh" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Daily" }));
    await waitFor(() =>
      expect(store.pages.find((page) => page.id === seed.pages.youtube.id)?.refreshCadence).toBe(
        "daily",
      ),
    );
    expect(await screen.findByText("Refresh: daily")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await user.click(await screen.findByRole("menuitem", { name: "Refresh now" }));
    expect(
      await screen.findByRole("region", { name: "Refresh of @animagraffs" }),
    ).toHaveTextContent("Refresh: Listing");
  });

  it("follows a page live when its scan ends elsewhere", async () => {
    const { db, seed } = researchSetup();
    const stream = fakeStream(db);
    renderApp(pagePath(seed.pages.tiktok.id), db, [], { createEventSource: stream.factory });
    await screen.findByRole("region", { name: "Scan of @mildly.elsewhere" });
    act(() => {
      saveMockResearchPage(db, { ...seed.pages.tiktok, activeScan: null, postsPerWeek: 3 });
    });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: /^Scan of/ })).not.toBeInTheDocument(),
    );
    const stats = document.querySelector("[data-slot='profile-stats']") as HTMLElement;
    expect(
      within(stats).getByText("Posts a week").closest("[data-slot='stat-tile']"),
    ).toHaveTextContent(/^Posts a week3/);
  });
});
