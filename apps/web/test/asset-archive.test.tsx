import type { AssetArchive, AssetDetail, ScheduledPost } from "@loomcast/contracts";
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { discardedSentence, unavailableLine } from "@/features/asset-archive/ArchivedStage";
import { postSummary } from "@/features/calendar/PostChip";
import { Poster } from "@/features/review-queue/Poster";
import { createQueryClient } from "@/lib/query-client";
import { mockAsset } from "@/mocks/content-item";
import { MOCK_USER } from "@/mocks/db";
import { itemSetup, renderItem } from "./support/content-item";

function archiveOf(overrides: Partial<AssetArchive> = {}): AssetArchive {
  return {
    archivedAt: "2026-11-03T03:10:00.000Z",
    bytes: 48_200_000,
    origin: "http://localhost:5176",
    thumbnailAssetId: null,
    available: true,
    unavailableReason: null,
    drivePath: "VPS Backups/loomcast-localhost/media/cutaway/2026/2026-10/reel.mp4",
    driveFileId: "file-1",
    restoredAt: null,
    discardedAt: null,
    driveDeletedAt: null,
    restore: null,
    ...overrides,
  };
}

/** The stage once the render's asset has loaded (the skeleton stage comes first). */
async function stageWith(text: string | RegExp) {
  await screen.findByText(text, {}, { timeout: 5000 });
  return screen.getByRole("region", { name: "Video" });
}

/** The published item with its render archived (or `status`). */
function archivedSetup(
  archive: Partial<AssetArchive> | null = {},
  status: AssetDetail["status"] = "archived",
  role: "owner" | "admin" = "owner",
) {
  const setup = itemSetup();
  setup.db.user = { ...MOCK_USER, role };
  const item = setup.items.published;
  const version = setup.db.contentVersions.find((entry) => entry.id === item.currentVersionId);
  const renderId = version?.renderAssetId;
  if (!renderId) throw new Error("the published item has no render");
  setup.db.assets.push(
    mockAsset({
      id: renderId,
      kind: "render",
      workspaceId: item.workspaceId,
      itemId: item.id,
      status,
      bytes: 48_200_000,
      filename: "morning-reel.mp4",
      archive: archive === null ? null : archiveOf(archive),
    }),
  );
  return { ...setup, item, renderId };
}

describe("archived stage", () => {
  it("shows the Drive badge, the date and the owner's actions instead of the player", async () => {
    const { db, item } = archivedSetup();
    renderItem(db, item.id);
    const stage = await stageWith("In Google Drive");
    expect(within(stage).getByText("Archived Nov 3, 2026 · 48.2 MB")).toBeTruthy();
    expect(within(stage).getByRole("button", { name: "Download" })).toBeTruthy();
    expect(within(stage).getByRole("button", { name: "Restore" })).toBeTruthy();
    expect(within(stage).getByRole("button", { name: "Discard" })).toBeTruthy();
    expect(within(stage).getByText("The video plays again after you restore it.")).toBeTruthy();
  });

  it("leaves Discard out for an admin", async () => {
    const { db, item } = archivedSetup({}, "archived", "admin");
    renderItem(db, item.id);
    const stage = await stageWith("In Google Drive");
    expect(within(stage).getByRole("button", { name: "Restore" })).toBeTruthy();
    expect(within(stage).queryByRole("button", { name: "Discard" })).toBeNull();
  });

  it("says why an archive from another environment can't be reached", async () => {
    const { db, item } = archivedSetup({
      available: false,
      unavailableReason: "other_environment",
      origin: "https://loomcast.prabhavalabs.com",
    });
    renderItem(db, item.id);
    const stage = await stageWith(
      /This video was archived from https:\/\/loomcast\.prabhavalabs\.com\. Open Loomcast there/,
    );
    expect(within(stage).getByRole("button", { name: "Download" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(within(stage).getByRole("link", { name: "Storage settings" })).toBeTruthy();
  });

  it("enters the restoring state", async () => {
    const { db, item } = archivedSetup();
    const { user } = renderItem(db, item.id);
    const stage = await stageWith("In Google Drive");
    await user.click(within(stage).getByRole("button", { name: "Restore" }));
    expect(
      await within(stage).findByText("You can leave this page. The restore keeps going."),
    ).toBeTruthy();
    expect(within(stage).getByText("Waiting to start…")).toBeTruthy();
  });

  it("shows a discarded video with what happened to the Drive copy", async () => {
    const { db, item } = archivedSetup({ discardedAt: "2026-11-10T08:00:00.000Z" }, "discarded");
    renderItem(db, item.id);
    const stage = await stageWith("Discarded");
    expect(
      within(stage).getByText(
        "The video is no longer in Loomcast. A copy is still in Google Drive.",
      ),
    ).toBeTruthy();
    expect(within(stage).queryByRole("button", { name: "Download" })).toBeNull();
  });

  it("discards with the Drive tick only after DELETE is typed", async () => {
    const { db, item } = archivedSetup();
    const { user } = renderItem(db, item.id);
    const stage = await stageWith("In Google Drive");
    await user.click(within(stage).getByRole("button", { name: "Discard" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Discard this video?")).toBeTruthy();
    const tick = within(dialog).getByRole("checkbox", {
      name: "Also delete permanently from Google Drive",
    });
    expect(tick.getAttribute("aria-checked")).toBe("false");
    const field = within(dialog).getByLabelText("Type DELETE to confirm");
    expect(field.hasAttribute("disabled")).toBe(true);
    await user.click(tick);
    expect(field.hasAttribute("disabled")).toBe(false);
    const confirm = within(dialog).getByRole("button", { name: "Discard and delete from Drive" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    await user.type(field, "delete");
    expect(confirm.hasAttribute("disabled")).toBe(false);
    await user.click(confirm);
    expect(
      await within(stage).findByText("The video was deleted, including the copy in Google Drive."),
    ).toBeTruthy();
  });
});

describe("archive words", () => {
  it("names each unavailable reason and each discarded case", () => {
    const asset = mockAsset({
      kind: "render",
      workspaceId: "w",
      itemId: "i",
      status: "archived",
      archive: archiveOf({ available: false, unavailableReason: "connection_error" }),
    });
    expect(unavailableLine(asset)).toBe(
      "Google Drive needs reconnecting before this video can be downloaded or restored.",
    );
    expect(
      unavailableLine({
        ...asset,
        archive: archiveOf({ available: false, unavailableReason: "not_connected" }),
      }),
    ).toBe(
      "Google Drive isn't connected, so this video can't be downloaded or restored right now.",
    );
    expect(discardedSentence({ ...asset, status: "discarded", archive: null })).toBe(
      "The video was deleted from the server. It was never published.",
    );
  });

  it("marks an archived preview and never asks for its video URL", () => {
    const queryClient = createQueryClient();
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <Poster preview={{ assetId: "a", type: "video", archive: "archived" }} />
      </QueryClientProvider>,
    );
    const mark = container.querySelector('[data-slot="archive-mark"]');
    expect(mark?.getAttribute("title")).toBe("Video is in Google Drive");
    expect(queryClient.getQueryCache().findAll({ queryKey: ["assets", "url", "a"] })).toEqual([]);
  });

  it("adds the archive sentence to a calendar post's name", () => {
    const post = {
      platform: "instagram",
      status: "published",
      publishAs: null,
      item: {
        title: "Reel",
        format: "reel",
        preview: { assetId: "a", type: "video", archive: "archived" },
      },
    } as unknown as ScheduledPost;
    expect(postSummary(post, "Nov 3, 09:00", undefined)).toMatch(
      / Video archived to Google Drive\.$/,
    );
  });
});
