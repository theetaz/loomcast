import type { ContentVersion } from "@loomcast/contracts";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { itemSetup, renderItem } from "./support/content-item";
import { recordRequests } from "./support/kb";

function currentVersion(db: ReturnType<typeof itemSetup>["db"], itemId: string) {
  const item = db.contentItems.find((entry) => entry.id === itemId);
  const version = db.contentVersions.find((entry) => entry.id === item?.currentVersionId);
  if (!version?.storyboard) throw new Error("The item in review has a storyboard.");
  return version as ContentVersion & { storyboard: NonNullable<ContentVersion["storyboard"]> };
}

/** The stage's video, once its link is in. */
async function stageVideo(title: string) {
  const stage = await screen.findByRole("region", { name: "Video" });
  const video = within(stage).getByLabelText(title) as HTMLVideoElement;
  await waitFor(() => expect(video.getAttribute("src")).toContain("/mock-media/"));
  await waitFor(() =>
    expect(within(stage).getByRole("slider", { name: "Seek" })).not.toHaveAttribute(
      "aria-disabled",
    ),
  );
  return video;
}

function advance(video: HTMLVideoElement, ms: number) {
  act(() => {
    video.currentTime = ms / 1000;
    video.dispatchEvent(new Event("timeupdate"));
  });
}

describe("storyboard scenes", () => {
  it("lays the scenes on a strip sized by length", async () => {
    const { db, items } = itemSetup();
    const { storyboard } = currentVersion(db, items.review.id);
    renderItem(db, items.review.id, "?tab=storyboard");
    const strip = await screen.findByRole("group", { name: "Scenes on the timeline" });
    const blocks = within(strip).getAllByRole("button");
    expect(blocks).toHaveLength(storyboard.frames.length);
    const first = storyboard.frames[0];
    if (!first) throw new Error("no frames");
    expect(blocks[0]).toHaveStyle({ flexGrow: String(first.endMs - first.startMs) });
    expect(blocks[0]).toHaveAccessibleName(/^Play scene 1, 0:00\.0 to 0:0\d\.\d$/);
    expect(screen.getByText(`${storyboard.frames.length} scenes`)).toBeInTheDocument();
  });

  it("plays a scene's range on the stage, marks its row and loops it on request", async () => {
    const { db, items } = itemSetup();
    const { storyboard } = currentVersion(db, items.review.id);
    const second = storyboard.frames[1];
    if (!second) throw new Error("no second frame");
    const { user } = renderItem(db, items.review.id, "?tab=storyboard");
    const video = await stageVideo(items.review.title);
    const rows = within(await screen.findByRole("list", { name: "Scenes" })).getAllByRole(
      "listitem",
    );
    const row = rows[1] as HTMLElement;

    await user.click(within(row).getByRole("button", { name: "Play scene 2" }));
    expect(video.currentTime * 1000).toBeCloseTo(second.startMs, 3);
    expect(video.paused).toBe(false);
    await waitFor(() => expect(row).toHaveAttribute("aria-current", "true"));
    expect(within(row).getByRole("button", { name: "Pause scene 2" })).toBeInTheDocument();
    advance(video, second.endMs - 5);
    expect(video.paused).toBe(true);

    await user.click(screen.getByRole("button", { name: "Loop scene" }));
    expect(screen.getByRole("button", { name: "Loop scene" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(row).getByRole("button", { name: "Play scene 2" }));
    advance(video, second.endMs - 5);
    expect(video.paused).toBe(false);
    expect(video.currentTime * 1000).toBeCloseTo(second.startMs, 3);
  });

  it("seeks to a scene's start without playing", async () => {
    const { db, items } = itemSetup();
    const { storyboard } = currentVersion(db, items.review.id);
    const third = storyboard.frames[2];
    if (!third) throw new Error("no third frame");
    const { user } = renderItem(db, items.review.id, "?tab=storyboard");
    const video = await stageVideo(items.review.title);
    const row = within(await screen.findByRole("list", { name: "Scenes" })).getAllByRole(
      "listitem",
    )[2] as HTMLElement;
    await user.click(within(row).getByRole("button", { name: /^Seek to / }));
    expect(video.currentTime * 1000).toBeCloseTo(third.startMs, 3);
    expect(video.paused).toBe(true);
  });

  it("moves between scenes with the arrow keys and loops with l", async () => {
    const { db, items } = itemSetup();
    const { user } = renderItem(db, items.review.id, "?tab=storyboard");
    await stageVideo(items.review.title);
    const list = await screen.findByRole("list", { name: "Scenes" });
    within(list).getByRole("button", { name: "Play scene 1" }).focus();
    await user.keyboard("{ArrowDown}");
    expect(within(list).getByRole("button", { name: "Play scene 2" })).toHaveFocus();
    await user.keyboard("{End}");
    const rows = within(list).getAllByRole("listitem");
    expect(
      within(rows.at(-1) as HTMLElement).getByRole("button", { name: /^Play scene/ }),
    ).toHaveFocus();
    await user.keyboard("{Home}{ArrowUp}");
    expect(within(list).getByRole("button", { name: "Play scene 1" })).toHaveFocus();
    await user.keyboard("l");
    expect(screen.getByRole("button", { name: "Loop scene" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("opens at a linked scene, in view and paused there", async () => {
    const { db, items } = itemSetup();
    const { storyboard } = currentVersion(db, items.review.id);
    const fourth = storyboard.frames[3];
    if (!fourth) throw new Error("no fourth frame");
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    renderItem(db, items.review.id, `?tab=storyboard&scene=${fourth.id}`);
    const video = await stageVideo(items.review.title);
    await waitFor(() => expect(video.currentTime * 1000).toBeCloseTo(fourth.startMs, 3));
    expect(video.paused).toBe(true);
    const row = document.querySelector(`[data-scene-id="${fourth.id}"]`);
    expect(scrolled.mock.contexts).toContain(row);
    scrolled.mockRestore();
  });

  it("says when the storyboard and the render differ in length", async () => {
    const { db, items } = itemSetup();
    renderItem(db, items.review.id, "?tab=storyboard");
    expect(
      await screen.findByText(
        /^Scene times come from the storyboard \(\d+ s\); the render is 42 s\.$/,
      ),
    ).toBeInTheDocument();
  });

  it("keeps the times but no play controls without a render", async () => {
    const { db, items } = itemSetup();
    const version = currentVersion(db, items.review.id);
    version.renderAssetId = null;
    renderItem(db, items.review.id, "?tab=storyboard");
    const list = await screen.findByRole("list", { name: "Scenes" });
    expect(screen.getByText("Play scenes once the video is rendered.")).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: /^Play scene/ })).not.toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: /^Seek to/ })).not.toBeInTheDocument();
    expect(within(list).getAllByText(/^0:\d\d\.\d$/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Loop scene" })).not.toBeInTheDocument();
  });

  it("edits a scene's slots from its menu into a new version", async () => {
    const { db, items } = itemSetup();
    const requests = recordRequests();
    const { user } = renderItem(db, items.review.id, "?tab=storyboard");
    const first = within(await screen.findByRole("list", { name: "Scenes" })).getAllByRole(
      "listitem",
    )[0] as HTMLElement;
    expect(within(first).getByText("Tier", { exact: false })).toBeInTheDocument();
    await user.click(within(first).getByRole("button", { name: "Actions for scene 1" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit slots" }));
    const headline = within(first).getByRole("textbox", { name: "headline" });
    await user.clear(headline);
    await user.type(headline, "One owner");
    await user.click(within(first).getByRole("button", { name: "Save as new version" }));
    await waitFor(() =>
      expect(
        requests.filter((r) => r.method === "POST" && r.path.endsWith("/versions")),
      ).toHaveLength(1),
    );
    const body = requests.find((r) => r.method === "POST" && r.path.endsWith("/versions"))
      ?.body as { storyboard: { frames: { slots: Record<string, string> }[] } };
    expect(body.storyboard.frames[0]?.slots.headline).toBe("One owner");
  });
});

describe("scene clips", () => {
  it("offers the times to copy where the browser can't cut", async () => {
    const { db, items } = itemSetup();
    const { user } = renderItem(db, items.review.id, "?tab=storyboard");
    await stageVideo(items.review.title);
    const first = within(await screen.findByRole("list", { name: "Scenes" })).getAllByRole(
      "listitem",
    )[0] as HTMLElement;
    await user.click(within(first).getByRole("button", { name: "Actions for scene 1" }));
    await user.click(await screen.findByRole("menuitem", { name: "Download clip" }));
    expect(
      await screen.findByText(
        /^This browser can't cut clips\. Download the full video; the scene is 0:00\.0–/,
      ),
    ).toBeInTheDocument();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    await user.click(screen.getByRole("button", { name: "Copy times" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^0:00\.0–0:0\d\.\d$/));
  });
});

describe("script segments", () => {
  it("plays a segment on the stage and seeks to its time", async () => {
    const { db, items } = itemSetup();
    const { user } = renderItem(db, items.review.id, "?tab=script");
    const video = await stageVideo(items.review.title);
    const segments = await screen.findByRole("list", { name: "Segments" });
    const second = within(segments).getAllByRole("listitem")[1] as HTMLElement;
    await user.click(within(second).getByRole("button", { name: /^Seek to / }));
    const start = video.currentTime;
    expect(start).toBeGreaterThan(0);
    expect(video.paused).toBe(true);
    video.currentTime = 0;
    await user.click(within(second).getByRole("button", { name: "Play segment 2" }));
    expect(video.currentTime).toBe(start);
    expect(video.paused).toBe(false);
  });
});
