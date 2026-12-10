import type { ArchiveRun, KeptItem } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { confirmsDelete, middleTruncate } from "@/features/asset-archive/DiscardMediaDialog";
import { validatePolicy } from "@/features/storage-archive/ArchivePolicyForm";
import { driveCardState } from "@/features/storage-archive/DriveCard";
import { driveErrorCopy } from "@/features/storage-archive/drive-return";
import { formatTook, runHourHelper, runHourOption } from "@/features/storage-archive/format";
import { runsNeeded } from "@/features/storage-archive/ServerStorage";
import { type MockDriveState, mockArchive, mockDriveStatus } from "@/mocks/archive";
import { createMockDb, MOCK_USER, mockId, mockWorkspace } from "@/mocks/db";
import { currentPath, renderApp } from "./support/render";

const workspace = mockWorkspace({ name: "Cutaway", slug: "cutaway" });

function db(
  state: MockDriveState = "connected",
  extra: Partial<ReturnType<typeof mockArchive>> = {},
) {
  return createMockDb({
    signedIn: true,
    workspaces: [workspace],
    archive: mockArchive({ driveState: state, ...extra }),
  });
}

function keptItem(title: string, overrides: Partial<KeptItem> = {}): KeptItem {
  return {
    itemId: mockId(),
    workspaceId: workspace.id,
    title,
    seriesName: null,
    preview: null,
    assetIds: [mockId()],
    files: 1,
    bytes: 48_200_000,
    posts: [{ platform: "instagram", status: "failed", scheduledAt: "2026-09-01T08:00:00.000Z" }],
    ...overrides,
  };
}

function run(overrides: Partial<ArchiveRun> = {}): ArchiveRun {
  return {
    id: mockId(),
    startedAt: "2026-11-20T03:00:00.000Z",
    finishedAt: "2026-11-20T03:04:12.000Z",
    mode: "live",
    trigger: "schedule",
    status: "finished",
    scanned: 12,
    archived: 10,
    bytesFreed: 482_000_000,
    skipped: 1,
    errors: [],
    errorCount: 0,
    progress: null,
    ...overrides,
  };
}

describe("storage settings logic", () => {
  it("reads each Drive card state from the status", () => {
    expect(driveCardState(mockDriveStatus("not_configured"))).toBe("not_configured");
    expect(driveCardState(mockDriveStatus("not_connected"))).toBe("not_connected");
    expect(driveCardState(mockDriveStatus("connected"))).toBe("connected");
    expect(driveCardState(mockDriveStatus("other_environment"))).toBe("other_environment");
    expect(driveCardState(mockDriveStatus("expired"))).toBe("error");
  });

  it("explains each sign-in error, and an unknown one generically", () => {
    expect(driveErrorCopy("state_expired")).toMatchObject({
      title: "The sign-in took too long",
      description: "Start again. You have 10 minutes to finish.",
    });
    expect(driveErrorCopy("account_mismatch", { previousEmail: "a@example.com" }).description).toBe(
      "Archived files are in a@example.com's Drive. Connect that account.",
    );
    expect(driveErrorCopy("weird")).toMatchObject({
      title: "Couldn't connect Google Drive",
      showCode: true,
    });
  });

  it("checks each policy field's range", () => {
    const valid = {
      enabled: false,
      afterDays: "30",
      minMb: "1",
      runHourUtc: 3,
      maxGbPerRun: "5",
      publicCopyTtlDays: "14",
      workspaceIds: null,
    };
    expect(validatePolicy(valid).request).toMatchObject({ minBytes: 1_000_000, afterDays: 30 });
    expect(validatePolicy({ ...valid, minMb: "2.5" }).request?.minBytes).toBe(2_500_000);
    for (const [field, value] of [
      ["afterDays", "0"],
      ["afterDays", "3651"],
      ["afterDays", "1.5"],
      ["minMb", "10001"],
      ["minMb", "1.25"],
      ["maxGbPerRun", "101"],
      ["publicCopyTtlDays", "366"],
    ] as const) {
      expect(validatePolicy({ ...valid, [field]: value }).errors, `${field}=${value}`).toEqual([
        field,
      ]);
    }
    expect(validatePolicy({ ...valid, workspaceIds: [] }).errors).toEqual(["workspaceIds"]);
  });

  it("labels the run hour in a half-hour zone and in a zone behind UTC", () => {
    const day = new Date("2026-11-20T12:00:00.000Z");
    expect(runHourHelper(3, day, "Asia/Colombo")).toBe("8:30 AM your time (Asia/Colombo)");
    expect(runHourHelper(20, day, "Asia/Colombo")).toBe(
      "1:30 AM your time (Asia/Colombo), the next day",
    );
    expect(runHourHelper(3, day, "America/New_York")).toBe(
      "10:00 PM your time (America/New_York), the day before",
    );
    expect(runHourOption(3, day, "Asia/Colombo")).toBe("03:00 UTC · 8:30 AM");
  });

  it("counts runs, durations and the type-to-confirm word", () => {
    expect(runsNeeded(11_200_000_000, 5)).toBe(3);
    expect(formatTook(252_000)).toBe("4 min 12 s");
    expect(confirmsDelete(" delete ", "Morning reel")).toBe(true);
    expect(confirmsDelete("Morning reel", "Morning reel")).toBe(true);
    expect(confirmsDelete("morning reel", "Morning reel")).toBe(false);
    expect(middleTruncate("a".repeat(30) + "b".repeat(30), 21)).toBe(
      `${"a".repeat(10)}…${"b".repeat(10)}`,
    );
  });
});

describe("storage & archive page", () => {
  it("is for the owner only", async () => {
    renderApp(
      "/settings/storage",
      createMockDb({
        signedIn: true,
        workspaces: [workspace],
        user: { ...MOCK_USER, role: "admin" },
      }),
    );
    expect(await screen.findByText("Only the owner can open Storage & archive")).toBeTruthy();
  });

  it("shows a server without a Google client as not configured", async () => {
    renderApp("/settings/storage", db("not_configured"));
    expect(await screen.findByText("Not configured on this server.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Setup guide" }).getAttribute("href")).toContain(
      "docs/runbooks/google-drive-archive.md",
    );
    expect(screen.queryByRole("button", { name: "Connect Google Drive" })).toBeNull();
  });

  it("offers to connect, and names the folder this environment will use", async () => {
    renderApp("/settings/storage", db("not_connected"));
    expect(await screen.findByText("Not connected.")).toBeTruthy();
    expect(screen.getByText("Loomcast only sees the files it creates in your Drive.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect Google Drive" })).toBeTruthy();
    expect(screen.getByText("Folder (created on connect)")).toBeTruthy();
    expect(screen.getAllByText("VPS Backups/loomcast-localhost/").length).toBeGreaterThan(0);
  });

  it("shows a connected Drive with its account, folder and storage", async () => {
    renderApp("/settings/storage", db("connected"));
    expect(await screen.findByText("Connected as owner@example.com.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
    expect(
      screen.getByRole("link", {
        name: "Open the archive folder in Google Drive (opens in a new tab)",
      }),
    ).toBeTruthy();
    expect(screen.getByText("61.4 GB of 100 GB used · 38.6 GB free")).toBeTruthy();
  });

  it("names a connection made on another environment and offers to connect here", async () => {
    renderApp("/settings/storage", db("other_environment"));
    expect(
      await screen.findByText(
        "Connected on another environment (https://loomcast.prabhavalabs.com). Not used here.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect Google Drive" })).toBeTruthy();
  });

  it("asks to reconnect an expired connection", async () => {
    renderApp("/settings/storage", db("expired"));
    expect(await screen.findByText("Google Drive needs reconnecting.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeTruthy();
  });

  it("strips the return from Google once and keeps the error in the card", async () => {
    const { router } = renderApp(
      "/settings/storage?drive_error=state_expired",
      db("not_connected"),
    );
    expect(await screen.findByText("Start again. You have 10 minutes to finish.")).toBeTruthy();
    await waitFor(() => expect(currentPath(router)).toBe("/settings/storage"));
  });

  it("confirms a disconnect, naming the archived files that stay", async () => {
    const { user } = renderApp(
      "/settings/storage",
      db("connected", {
        storage: {
          ...mockArchive().storage,
          archived: { files: 12, bytes: 578_000_000 },
        },
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText(/The 12 archived files \(578 MB\) stay in your Drive/),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    expect(await screen.findByText("Not connected.")).toBeTruthy();
  });

  it("asks before turning automatic archiving on, and saves", async () => {
    const mock = db("connected");
    const { user } = renderApp("/settings/storage", mock);
    const toggle = await screen.findByRole("switch", { name: "Archive automatically every day" });
    await user.click(toggle);
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Turn on automatic archiving?")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(mock.archive?.settings.enabled).toBe(true));
  });

  it("shows a field's error and keeps the form from saving", async () => {
    const { user } = renderApp("/settings/storage", db("connected"));
    const after = await screen.findByLabelText("Archive after");
    await user.clear(after);
    await user.type(after, "0");
    await user.tab();
    expect(screen.getByText("Enter a whole number from 1 to 3,650.")).toBeTruthy();
    expect(after.getAttribute("aria-invalid")).toBe("true");
  });

  it("disables the switch until Drive is connected", async () => {
    renderApp("/settings/storage", db("not_connected"));
    const toggle = await screen.findByRole("switch", { name: "Archive automatically every day" });
    expect(toggle.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Connect Google Drive to turn this on.")).toBeTruthy();
  });

  it("says what the next run moves, and confirms Run now with the cap", async () => {
    const mock = db("connected", {
      preview: {
        eligible: { files: 2104, bytes: 11_200_000_000, missing: 0 },
        byWorkspace: [{ workspaceId: workspace.id, files: 2104, bytes: 11_200_000_000 }],
        kept: { items: 0, files: 0, bytes: 0 },
        cutoffDays: 30,
        generatedAt: new Date().toISOString(),
      },
    });
    const { user } = renderApp("/settings/storage", mock);
    expect(await screen.findByText("Next run would archive 2,104 files, 11.2 GB.")).toBeTruthy();
    expect(
      screen.getByText(/Each run moves up to 5 GB, so this takes about 3 runs\./),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Run now" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Archive up to 5 GB now?")).toBeTruthy();
    expect(
      within(dialog).getByText(/This run moves up to 5 GB\. The rest goes in later runs\./),
    ).toBeTruthy();
    expect(within(dialog).getByText(/Automatic archiving stays off\./)).toBeTruthy();
  });

  it("says when there is nothing to archive", async () => {
    renderApp("/settings/storage", db("connected"));
    expect(await screen.findByText("Nothing to archive right now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Run now" }).hasAttribute("disabled")).toBe(true);
  });

  it("lists runs, and opens a run's errors", async () => {
    const { user } = renderApp(
      "/settings/storage",
      db("connected", {
        runs: [
          run({
            errorCount: 2,
            errors: [
              {
                code: "md5_mismatch",
                message: "Mismatch.",
                filename: "reel.mp4",
                itemTitle: "Reel",
              },
              { code: "object_missing", message: "Gone." },
            ],
          }),
        ],
      }),
    );
    const table = await screen.findByRole("table", { name: "Archive runs" });
    expect(within(table).getByText("Finished with 2 errors")).toBeTruthy();
    await user.click(within(table).getByRole("button", { name: /Details of the run started/ }));
    expect(
      screen.getByText(/The copy in Drive didn't match, so the file was kept on the server\./),
    ).toBeTruthy();
    expect(screen.getByText("Scanned 12 · archived 10 · skipped 1 · 2 errors")).toBeTruthy();
  });

  it("shows no runs yet", async () => {
    renderApp("/settings/storage", db("connected"));
    expect(await screen.findByText("No runs yet")).toBeTruthy();
  });

  it("selects kept media by row, group and all, and deletes it", async () => {
    const kept = [keptItem("First reel"), keptItem("Second reel"), keptItem("Third reel")];
    const mock = db("connected", { kept });
    const { user } = renderApp("/settings/storage", mock);
    const table = await screen.findByRole("table", { name: "Media kept on the server" });
    expect(screen.getByText("None selected")).toBeTruthy();
    await user.click(within(table).getByRole("checkbox", { name: "Select First reel" }));
    expect(screen.getByText("1 selected · 48.2 MB")).toBeTruthy();
    await user.click(within(table).getByRole("checkbox", { name: "Select all in Cutaway" }));
    expect(screen.getByText("3 selected · 145 MB")).toBeTruthy();
    await user.click(within(table).getByRole("checkbox", { name: "Select all kept media" }));
    expect(screen.getByText("None selected")).toBeTruthy();

    await user.click(within(table).getByRole("checkbox", { name: "Select Second reel" }));
    await user.click(screen.getByRole("button", { name: "Delete from server" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText('Delete the media of "Second reel"?')).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(mock.archive?.kept.map((item) => item.title)).toEqual(["First reel", "Third reel"]),
    );
  });

  it("says nothing is kept", async () => {
    renderApp("/settings/storage", db("connected"));
    expect(await screen.findByText("Nothing is being kept")).toBeTruthy();
  });
});
