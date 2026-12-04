import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { researchPagePath } from "@/features/research/links";
import { competitorsListTarget, competitorTarget } from "@/features/research/page/legacy";
import {
  mockCompetitor,
  mockCompetitorReference,
  mockCompetitorReport,
  mockCompetitorScan,
} from "@/mocks/competitors";
import { mockId } from "@/mocks/db";
import { currentPath, renderApp } from "./support/render";
import { RESEARCH_WORKSPACE_SLUG, researchBase, researchSetup } from "./support/research";

const SCANNED = "2026-10-10T08:00:00.000Z";
const competitorsBase = `/w/${RESEARCH_WORKSPACE_SLUG}/competitors`;

/**
 * The research fixtures plus two old competitors: `interestingengineering`, backfilled into its
 * research page, with a finished scan of two videos (one analysed) and a report, and `gone`, which
 * has no research page.
 */
function legacySetup() {
  const setup = researchSetup();
  const { db, workspace, seed } = setup;
  const page = seed.pages.instagramOfficial;
  const competitor = mockCompetitor({
    workspaceId: workspace.id,
    platform: "instagram",
    handle: page.handle,
    researchPageId: page.id,
  });
  const orphan = mockCompetitor({
    workspaceId: workspace.id,
    platform: "threads",
    handle: "gone",
  });
  const references = [
    { caption: "How a jet engine starts", analysisStatus: "done" as const },
    { caption: null, analysisStatus: "failed" as const },
  ].map((video, index) =>
    mockCompetitorReference({
      workspaceId: workspace.id,
      platform: "instagram",
      handle: page.handle,
      url: `https://www.instagram.com/reel/ie${index + 1}/`,
      caption: video.caption,
      analysisStatus: video.analysisStatus,
      createdAt: SCANNED,
    }),
  );
  const report = mockCompetitorReport({
    workspaceId: workspace.id,
    platform: "instagram",
    handle: page.handle,
    at: SCANNED,
  });
  const scan = mockCompetitorScan({
    competitorId: competitor.id,
    workspaceId: workspace.id,
    status: "done",
    createdAt: SCANNED,
    reportEntryId: report.id,
    videos: references.map((entry, index) => ({
      rank: index + 1,
      entryId: entry.id,
      url: entry.reference?.url ?? "",
      caption: entry.bodyMd || null,
      metrics: {
        views: index === 0 ? 1_480_000 : null,
        likes: null,
        comments: null,
        postedAt: null,
      },
      analysisStatus: entry.reference?.analysisStatus ?? "done",
    })),
  });
  const empty = mockCompetitorScan({
    competitorId: competitor.id,
    workspaceId: workspace.id,
    status: "failed",
    createdAt: SCANNED,
  });
  db.competitors.push(competitor, orphan);
  db.kbEntries.push(...references, report);
  db.competitorScans.push(scan, empty);
  return { ...setup, page, competitor, orphan, scan, empty, report, references };
}

function earlierScan() {
  return screen.findByRole("dialog", { name: "Earlier scan" });
}

describe("old competitors addresses", () => {
  it("opens the old list as Research > Pages, keeping search and hash", async () => {
    const { db } = legacySetup();
    const { router } = renderApp(`${competitorsBase}?from=mail#top`, db);
    await waitFor(() => expect(currentPath(router)).toBe(`${researchBase}/pages?from=mail#top`));
    expect(competitorsListTarget(RESEARCH_WORKSPACE_SLUG, { searchStr: "", hash: "" })).toBe(
      `${researchBase}/pages`,
    );
  });

  it("opens an old competitor as the research page it became", async () => {
    const { db, page, competitor } = legacySetup();
    const { router } = renderApp(`${competitorsBase}/${competitor.id}`, db);
    expect(await screen.findByRole("heading", { name: `@${page.handle}`, level: 1 })).toBeVisible();
    expect(currentPath(router)).toBe(researchPagePath(RESEARCH_WORKSPACE_SLUG, page.id));
    expect(screen.queryByRole("dialog", { name: "Earlier scan" })).toBeNull();
  });

  it("opens Pages for a competitor with no page, an unknown one and a malformed id", async () => {
    const { db, orphan } = legacySetup();
    for (const id of [orphan.id, mockId(), "not-an-id"]) {
      const view = renderApp(`${competitorsBase}/${id}`, db);
      await waitFor(() => expect(currentPath(view.router)).toBe(`${researchBase}/pages`));
      view.unmount();
    }
  });

  it("works out each target without the router", async () => {
    const { db, page, competitor, orphan } = legacySetup();
    renderApp(researchBase, db);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const location = { searchStr: "?a=1", hash: "x" };
    await expect(
      competitorTarget(queryClient, RESEARCH_WORKSPACE_SLUG, competitor.id, location, "nope"),
    ).resolves.toBe(`${researchBase}/pages/${page.id}?a=1#x`);
    await expect(
      competitorTarget(queryClient, RESEARCH_WORKSPACE_SLUG, orphan.id, location),
    ).resolves.toBe(`${researchBase}/pages?a=1#x`);
    await expect(
      competitorTarget(queryClient, RESEARCH_WORKSPACE_SLUG, mockId(), location),
    ).resolves.toBe(`${researchBase}/pages?a=1#x`);
  });

  it("opens an old scan read-only beside the page, with its videos and report", async () => {
    const { db, page, competitor, scan, report, references } = legacySetup();
    const { router, user } = renderApp(`${competitorsBase}/${competitor.id}/scans/${scan.id}`, db);

    const panel = await earlierScan();
    expect(currentPath(router)).toBe(
      researchPagePath(RESEARCH_WORKSPACE_SLUG, page.id, { legacyScan: scan.id }),
    );
    expect(await within(panel).findByRole("link", { name: "Open its report" })).toHaveAttribute(
      "href",
      `/w/${RESEARCH_WORKSPACE_SLUG}/kb/${report.id}`,
    );
    expect(within(panel).getByText(/^Done · .* · read-only, from before Research$/)).toBeVisible();

    const videos = within(within(panel).getByRole("list", { name: "Videos of the scan" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(videos).toEqual([
      "1How a jet engine starts1.5M views · Analyzed",
      `2${references[1]?.reference?.url}Failed`,
    ]);
    expect(within(panel).getByRole("link", { name: "How a jet engine starts" })).toHaveAttribute(
      "href",
      `/w/${RESEARCH_WORKSPACE_SLUG}/kb/${references[0]?.id}`,
    );

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(currentPath(router)).toBe(researchPagePath(RESEARCH_WORKSPACE_SLUG, page.id)),
    );
    expect(screen.queryByRole("dialog", { name: "Earlier scan" })).toBeNull();
    expect(screen.getByRole("heading", { name: `@${page.handle}`, level: 1 })).toBeVisible();
  });

  it("says when an old scan wrote no report and picked no videos", async () => {
    const { db, page, empty } = legacySetup();
    renderApp(researchPagePath(RESEARCH_WORKSPACE_SLUG, page.id, { legacyScan: empty.id }), db);
    const panel = await earlierScan();
    expect(await within(panel).findByText("This scan wrote no report.")).toBeVisible();
    expect(within(panel).getByText("It picked no videos.")).toBeVisible();
  });

  it("says when an old scan can't be read, and ignores a malformed one", async () => {
    const { db, page } = legacySetup();
    const missing = renderApp(
      researchPagePath(RESEARCH_WORKSPACE_SLUG, page.id, { legacyScan: mockId() }),
      db,
    );
    expect(await within(await earlierScan()).findByRole("alert")).toHaveTextContent(/scan/i);
    missing.unmount();

    const { router } = renderApp(
      researchPagePath(RESEARCH_WORKSPACE_SLUG, page.id, { legacyScan: "nope" }),
      db,
    );
    expect(await screen.findByRole("heading", { name: `@${page.handle}`, level: 1 })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Earlier scan" })).toBeNull();
    expect(router.state.location.search).toEqual({});
  });
});
