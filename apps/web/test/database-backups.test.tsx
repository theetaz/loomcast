import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { backupsLine, inDriveLabel } from "@/features/storage-archive/DatabaseBackups";
import {
  type MockBackups,
  type MockDriveState,
  mockArchive,
  mockBackupStatus,
} from "@/mocks/archive";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { renderApp } from "./support/render";

const workspace = mockWorkspace({ name: "Cutaway", slug: "cutaway" });

function db(state: MockDriveState = "connected", backups: Partial<MockBackups> = {}) {
  const archive = mockArchive({ driveState: state });
  archive.backups = { ...archive.backups, ...backups };
  return createMockDb({ signedIn: true, workspaces: [workspace], archive });
}

/** The card once its status has loaded (the heading shows while it loads). */
async function card() {
  const toggle = await screen.findByRole("switch", {
    name: "Copy nightly backups to Google Drive",
  });
  const section = toggle.closest("section");
  if (section === null) throw new Error("the card has no section");
  return section;
}

describe("database backups logic", () => {
  it("says what each state means", () => {
    const archive = mockArchive({ driveState: "connected" });
    archive.backups.handedOver = false;
    expect(backupsLine(mockBackupStatus(archive))).toMatchObject({ tone: "gray" });
    archive.backups = { ...archive.backups, handedOver: true, enabled: true, waiting: false };
    expect(backupsLine(mockBackupStatus(archive))).toEqual({
      tone: "green",
      text: "The newest backup is in Google Drive.",
    });
    archive.backups.failure = {
      code: "md5_mismatch",
      message: "The copy didn't match, so it will be copied again.",
      at: "2026-12-10T03:00:00.000Z",
    };
    expect(backupsLine(mockBackupStatus(archive))).toEqual({
      tone: "red",
      text: "The copy didn't match, so it will be copied again.",
    });
    archive.driveState = "not_connected";
    expect(backupsLine(mockBackupStatus(archive)).tone).toBe("amber");
  });

  it("counts the copies in Drive by kind", () => {
    const archive = mockArchive({ driveState: "connected" });
    archive.backups = { ...archive.backups, daily: 14, weekly: 8 };
    expect(inDriveLabel(mockBackupStatus(archive))).toBe("14 daily · 8 weekly");
  });
});

describe("database backups card", () => {
  it("turns copying on and copies now", async () => {
    const mock = db("connected");
    const { user } = renderApp("/settings/storage", mock);
    const section = await card();
    expect(within(section).getByText("Off. Backups stay on the server only.")).toBeTruthy();
    expect(within(section).queryByRole("button", { name: "Copy now" })).toBeNull();

    await user.click(
      within(section).getByRole("switch", { name: "Copy nightly backups to Google Drive" }),
    );
    await waitFor(() => expect(mock.archive?.backups.enabled).toBe(true));
    expect(
      await within(section).findByText("The newest backup is copied at the next hourly check."),
    ).toBeTruthy();
    expect(within(section).getByText(/VPS Backups\/loomcast-localhost\/database\//)).toBeTruthy();

    await user.click(within(section).getByRole("button", { name: "Copy now" }));
    expect(await within(section).findByText("The newest backup is in Google Drive.")).toBeTruthy();
    expect(within(section).getByText("1 daily · 0 weekly")).toBeTruthy();
  });

  it("keeps the switch off when the server hands no backups over", async () => {
    renderApp("/settings/storage", db("connected", { handedOver: false }));
    const section = await card();
    const toggle = within(section).getByRole("switch", {
      name: "Copy nightly backups to Google Drive",
    });
    expect(toggle.hasAttribute("disabled")).toBe(true);
    expect(within(section).getByText(/doesn't hand encrypted backups over yet/)).toBeTruthy();
    expect(within(section).queryByText("Last copied")).toBeNull();
  });

  it("refuses to turn on without Drive connected, and says why", async () => {
    const mock = db("not_connected");
    const { user } = renderApp("/settings/storage", mock);
    const section = await card();
    await user.click(
      within(section).getByRole("switch", { name: "Copy nightly backups to Google Drive" }),
    );
    expect(await screen.findByText("Couldn't change database backups")).toBeTruthy();
    expect(mock.archive?.backups.enabled).toBe(false);
  });

  it("says copying is waiting when Drive was disconnected after turning it on", async () => {
    renderApp("/settings/storage", db("not_connected", { enabled: true }));
    const section = await card();
    expect(
      within(section).getByText(
        "Copying is on, but Google Drive isn't connected here. Backups wait until it is.",
      ),
    ).toBeTruthy();
    expect(within(section).queryByRole("button", { name: "Copy now" })).toBeNull();
  });
});
