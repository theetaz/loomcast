import { describe, expect, it } from "vitest";
import {
  ARCHIVE_SETTINGS_DEFAULTS,
  ASSET_STATUSES,
  AssetDetailSchema,
  DiscardAssetRequestSchema,
  DRIVE_BACKUP_RETENTION,
  DRIVE_OAUTH_SCOPES,
  DriveBackupManifestSchema,
  DriveBackupStatusSchema,
  ItemPreviewSchema,
  KeptAssetsRequestSchema,
  routes,
  StartArchiveRunRequestSchema,
  scheduledTaskRegistry,
  UpdateArchiveSettingsRequestSchema,
} from "../src";

const ID = "0b8f2a4e-7c1d-4e5f-9a6b-3c2d1e0f9a8b";

describe("archive contracts", () => {
  it("adds the archived and discarded asset statuses", () => {
    expect(ASSET_STATUSES).toContain("archived");
    expect(ASSET_STATUSES).toContain("discarded");
  });

  it("asks Google for the drive.file scope only", () => {
    const drive = DRIVE_OAUTH_SCOPES.filter((scope) => scope.includes("/auth/drive"));
    expect(drive).toEqual(["https://www.googleapis.com/auth/drive.file"]);
  });

  it("starts with archiving off and accepts the defaults", () => {
    expect(ARCHIVE_SETTINGS_DEFAULTS.enabled).toBe(false);
    expect(UpdateArchiveSettingsRequestSchema.safeParse(ARCHIVE_SETTINGS_DEFAULTS).success).toBe(
      true,
    );
  });

  it("checks the policy ranges", () => {
    const valid = { ...ARCHIVE_SETTINGS_DEFAULTS };
    const bad = [
      { afterDays: 0 },
      { afterDays: 3_651 },
      { afterDays: 1.5 },
      { minBytes: -1 },
      { minBytes: 10_000_000_001 },
      { runHourUtc: 24 },
      { maxGbPerRun: 0 },
      { maxGbPerRun: 101 },
      { publicCopyTtlDays: 366 },
      { workspaceIds: [] },
      { workspaceIds: [ID, ID] },
    ];
    for (const change of bad) {
      expect(
        UpdateArchiveSettingsRequestSchema.safeParse({ ...valid, ...change }).success,
        JSON.stringify(change),
      ).toBe(false);
    }
    expect(
      UpdateArchiveSettingsRequestSchema.safeParse({ ...valid, workspaceIds: [ID] }).success,
    ).toBe(true);
  });

  it("defaults a run to live and a discard to keeping the Drive copy", () => {
    expect(StartArchiveRunRequestSchema.parse({})).toEqual({ mode: "live" });
    expect(DiscardAssetRequestSchema.parse({})).toEqual({ deleteFromDrive: false });
  });

  it("refuses repeated or missing kept asset ids", () => {
    expect(KeptAssetsRequestSchema.safeParse({ assetIds: [] }).success).toBe(false);
    expect(KeptAssetsRequestSchema.safeParse({ assetIds: [ID, ID] }).success).toBe(false);
  });

  it("reads an item preview with or without the archive mark", () => {
    expect(ItemPreviewSchema.parse({ assetId: ID, type: "image" })).toEqual({
      assetId: ID,
      type: "image",
    });
    expect(
      ItemPreviewSchema.parse({ assetId: ID, type: "video", archive: "archived" }).archive,
    ).toBe("archived");
  });

  it("reads an asset detail without an archive as null", () => {
    const detail = AssetDetailSchema.parse({
      id: ID,
      workspaceId: ID,
      itemId: ID,
      kind: "render",
      status: "archived",
      filename: "reel.mp4",
      mime: "video/mp4",
      bytes: 10,
      sha256: "a".repeat(64),
      width: null,
      height: null,
      durationMs: null,
      probe: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      finalizedAt: null,
      alignment: null,
    });
    expect(detail.archive).toBeNull();
  });

  it("serves the Drive callback at the documented redirect path", () => {
    expect(routes["drive.connectCallback"].path).toBe("/api/drive/connect/callback");
    expect(routes["assets.download"].path).toBe("/api/assets/:id/download");
  });

  it("reads the backup service's hand-over list and refuses an unencrypted name", () => {
    const file = {
      file: "loomcast-20261210T023000Z.dump.age",
      at: "2026-12-10T02:30:00Z",
      bytes: 8_000_000,
      sha256: "a".repeat(64),
      weekly: false,
    };
    expect(DriveBackupManifestSchema.parse({ version: 1, files: [file] }).files).toHaveLength(1);
    for (const name of [
      "loomcast-20261210T023000Z.dump",
      "../loomcast-20261210T023000Z.dump.age",
      "loomcast-20261210T023000Z.dump.age.sha256",
    ]) {
      expect(
        DriveBackupManifestSchema.safeParse({ version: 1, files: [{ ...file, file: name }] })
          .success,
      ).toBe(false);
    }
  });

  it("keeps 14 daily and 8 weekly database backups in Drive", () => {
    expect(DRIVE_BACKUP_RETENTION).toEqual({ daily: 14, weekly: 8 });
    expect(routes["archive.backups"].path).toBe("/api/archive/backups");
    expect(routes["archive.syncBackups"].method).toBe("POST");
    expect(scheduledTaskRegistry["archive.backups"].payload.parse({})).toEqual({});
    const status = DriveBackupStatusSchema.parse({
      state: "off",
      enabled: false,
      folderPath: null,
      retention: DRIVE_BACKUP_RETENTION,
      newestOnServer: null,
      lastCopy: null,
      inDrive: { daily: 0, weekly: 0, bytes: 0 },
      lastError: null,
    });
    expect(status.state).toBe("off");
  });
});
