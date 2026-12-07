import { STUDIO_ERROR_KINDS, type StudioErrorKind } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { failureView, warningText } from "@/features/studio-projects/run-words";
import { mockFailedRuns, studioRunsSeed } from "@/mocks/studio-runs";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const runRow = (id: string) => {
  const row = document.querySelector<HTMLElement>(`[data-run-id="${id}"]`);
  if (!row) throw new Error(`No row for run ${id}`);
  return row;
};

/** What each kind's row says, from section 4c, for a run on the Mac mini of a TikTok post. */
const WORDS: Record<StudioErrorKind, string> = {
  login_required: "This post needs a login. Loomcast never uses your accounts.",
  private_or_removed: "The post is private or was removed.",
  geo_blocked: "The post is not available in the country Mac mini is in.",
  rate_limited: "TikTok kept asking us to slow down (3 tries). Try again later.",
  network: "Network problem on Mac mini.",
  too_long: "The video is longer than 15 minutes, the most a run takes.",
  too_large: "The file is larger than 500 MB, the most a run takes.",
  unsupported_link: "Paste a link to one post.",
  engine_missing: "Mac mini is missing the breakdown engine (cm analyze setup).",
  item_busy: "Another run is using this post on Mac mini.",
  analysis_missing: "Mac mini no longer has this analysis. Analyse again.",
  timeout: "Stopped after 30 min.",
  agent_lost: "Mac mini stopped answering.",
  upload_failed: "Saving the outputs failed.",
  output_missing: "breakdown.json was not written.",
  cm_failed: "panic: runtime error: index out of range [3] with length 3",
};

async function openFailed() {
  const setup = studioSetup();
  const seed = studioRunsSeed(setup.workspace.id);
  setup.studio.runs.push(...Object.values(seed.failed), seed.withWarnings);
  const view = renderApp(projectPath(ids.b2, "research"), setup.db);
  await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
  return { ...setup, ...view, seed };
}

describe("a failed run, by its error kind", () => {
  it("words every kind and names the Mac", async () => {
    const { seed } = await openFailed();
    for (const kind of STUDIO_ERROR_KINDS) {
      const row = runRow(seed.failed[kind].id);
      expect(row.querySelector("[data-slot=failure]"), kind).toHaveTextContent(WORDS[kind]);
      expect(row.querySelector("[data-slot=device-chip]"), kind).toHaveTextContent("Mac mini");
      expect(within(row).getByRole("button", { name: "Details" })).toBeVisible();
    }
    // A review is run again from its analysis; a tool run again as it was.
    expect(
      within(runRow(seed.failed.network.id)).getByRole("button", { name: "Run again" }),
    ).toBeVisible();
    expect(
      within(runRow(seed.failed.analysis_missing.id)).queryByRole("button", { name: "Run again" }),
    ).not.toBeInTheDocument();
  });

  it("decides by the kind, never by the message", () => {
    const run = mockFailedRuns("w").private_or_removed;
    const view = failureView(
      { ...run, error: { code: "private_or_removed", message: "login wall", retryable: false } },
      "instagram",
    );
    expect(view.text).toBe("The post is private or was removed.");
    expect(view.actions).toEqual([]);
  });

  it("offers an upload or the Mac's own login for a post behind a login", async () => {
    const { seed, user } = await openFailed();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    const click = vi.spyOn(HTMLInputElement.prototype, "click");
    const row = runRow(seed.failed.login_required.id);
    await user.click(within(row).getByRole("button", { name: "Upload the video instead" }));
    expect(click).toHaveBeenCalled();
    expect(click.mock.contexts.at(-1)).toHaveAccessibleName("Upload a source file");

    await user.click(within(row).getByRole("button", { name: "Run it on the Mac" }));
    expect(writeText).toHaveBeenCalledWith(
      "cm analyze --deep https://www.tiktok.com/@mildly.elsewhere/video/7300000000000000001",
    );
    click.mockRestore();
    writeText.mockRestore();
  });

  it("analyses again, then reviews, when the review's analysis is gone", async () => {
    const requests = recordRequests();
    const { seed, user } = await openFailed();
    await user.click(
      within(runRow(seed.failed.analysis_missing.id)).getByRole("button", {
        name: "Analyse again",
      }),
    );
    await waitFor(() =>
      expect(requests.find((request) => request.path.endsWith("/runs"))?.body).toMatchObject({
        tool: "cm.analyze",
        sourceId: ids.b2Reel,
        followUps: ["review"],
      }),
    );
  });

  it("says how many outputs were saved before a run failed", async () => {
    const { seed } = await openFailed();
    expect(
      within(runRow(seed.failed.output_missing.id)).getByText(
        "3 outputs were saved before it failed.",
      ),
    ).toBeVisible();
    expect(
      within(runRow(seed.failed.network.id)).queryByText(/saved before it failed/),
    ).not.toBeInTheDocument();
  });
});

describe("a run that succeeded with warnings", () => {
  it("counts its warnings in amber and lists them on demand", async () => {
    const { seed, user } = await openFailed();
    const row = runRow(seed.withWarnings.id);
    const toggle = within(row).getByRole("button", { name: "2 warnings" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    const list = within(row).getByRole("list", { name: "Warnings of cm analyze" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Splitting voice and music failed; the mix was kept.",
      "On-screen text could not be read.",
    ]);
  });

  it("words a warning without its own message by its code", () => {
    expect(warningText({ code: "no_speech", message: "" })).toBe("No speech was found.");
    expect(warningText({ code: "something_new", message: "" })).toBe("something_new");
  });
});
