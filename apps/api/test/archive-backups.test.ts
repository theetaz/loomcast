import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DriveBackupManifest, DriveBackupStatus } from "@loomcast/contracts";
import { driveBackupFailures, driveBackupUploads, driveConnections } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Alert } from "../src/lib/alerts";
import { type ArchiveHarness, createArchiveHarness, DAY } from "./archive-support";
import { send } from "./support";

// Database backups copied to Drive. The backup service's hand-over directory is a temporary
// BACKUP_DIR with `drive/index.json` and encrypted `.dump.age` files (random bytes here: the api
// never decrypts them).

let h: ArchiveHarness;
let backupDir: string;
let alerts: Alert[];

beforeEach(async () => {
  backupDir = await mkdtemp(join(tmpdir(), "loomcast-backups-"));
  alerts = [];
  h = await createArchiveHarness({ backupDir, alert: (alert) => void alerts.push(alert) });
});

afterEach(async () => {
  await h.close();
  await rm(backupDir, { recursive: true, force: true });
});

interface HandedOver {
  file: string;
  body: Buffer;
  at: string;
  weekly: boolean;
}

/** `loomcast-<stamp>.dump.age` for `daysAgo` days before the test clock. */
function backupName(daysAgo: number): { file: string; at: string } {
  const at = new Date(h.t.clock.now().getTime() - daysAgo * DAY);
  at.setUTCHours(2, 30, 0, 0);
  const stamp = at
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  return { file: `loomcast-${stamp}.dump.age`, at: at.toISOString().replace(/\.\d{3}/, "") };
}

/** Writes the encrypted files and the hand-over list, the way backup.sh does. */
async function handOver(
  entries: Array<{ daysAgo: number; weekly?: boolean; bytes?: number }>,
  options: { listedSha?: (body: Buffer) => string } = {},
): Promise<HandedOver[]> {
  const dir = join(backupDir, "drive");
  await mkdir(dir, { recursive: true });
  const out: HandedOver[] = [];
  for (const entry of entries) {
    const { file, at } = backupName(entry.daysAgo);
    const body = randomBytes(entry.bytes ?? 40_000);
    await writeFile(join(dir, file), body);
    out.push({ file, body, at, weekly: entry.weekly ?? false });
  }
  const manifest: DriveBackupManifest = {
    version: 1,
    files: out.map((entry) => ({
      file: entry.file,
      at: entry.at,
      bytes: entry.body.length,
      sha256: (options.listedSha ?? sha256)(entry.body),
      weekly: entry.weekly,
    })),
  };
  await writeFile(join(dir, "index.json"), JSON.stringify(manifest));
  return out;
}

function sha256(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

async function status(cookie = h.owner.cookie): Promise<DriveBackupStatus> {
  const response = await send(h.t.app, "GET", "/api/archive/backups", { cookie });
  expect(response.status).toBe(200);
  return (await response.json()) as DriveBackupStatus;
}

function setEnabled(enabled: boolean, cookie = h.owner.cookie): Promise<Response> {
  return send(h.t.app, "PUT", "/api/archive/backups", { cookie, body: { enabled } });
}

/** "Copy now", then every due task. */
async function copyNow(): Promise<Response> {
  const response = await send(h.t.app, "POST", "/api/archive/backups/sync", {
    cookie: h.owner.cookie,
  });
  await h.drain();
  return response;
}

/** Drive files under `database/`, by path. */
function backupFiles(): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const file of h.google.contentFiles()) {
    const path = h.google.pathOf(file.id);
    if (path.includes("/database/") && file.body !== null) out.set(path, file.body);
  }
  return out;
}

async function connectAndEnable(): Promise<void> {
  expect((await h.connect()).status).toBe(302);
  expect((await setEnabled(true)).status).toBe(200);
}

describe("database backups in Drive", () => {
  it("is owner-only", async () => {
    await handOver([{ daysAgo: 0 }]);
    const get = await send(h.t.app, "GET", "/api/archive/backups", { cookie: h.admin.cookie });
    expect(get.status).toBe(403);
    expect((await setEnabled(true, h.admin.cookie)).status).toBe(403);
    const sync = await send(h.t.app, "POST", "/api/archive/backups/sync", {
      cookie: h.admin.cookie,
    });
    expect(sync.status).toBe(403);
  });

  it("is off by default and copies nothing until the owner turns it on", async () => {
    await handOver([{ daysAgo: 0 }]);
    expect((await h.connect()).status).toBe(302);
    await h.deps.scheduler.ensureRecurring();
    await h.drain();
    expect(backupFiles().size).toBe(0);
    expect((await status()).state).toBe("off");
    const sync = await send(h.t.app, "POST", "/api/archive/backups/sync", {
      cookie: h.owner.cookie,
    });
    expect(sync.status).toBe(409);
  });

  it("says not configured, and refuses to turn on, when no backups are handed over", async () => {
    expect((await h.connect()).status).toBe(302);
    expect((await status()).state).toBe("not_configured");
    const response = await setEnabled(true);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("BACKUP_DRIVE");
  });

  it("refuses to turn on without Drive connected on this environment", async () => {
    await handOver([{ daysAgo: 0 }]);
    expect((await setEnabled(true)).status).toBe(400);
    expect((await status()).state).toBe("off");
  });

  it("copies daily and weekly backups to the environment's database folder", async () => {
    const handed = await handOver([{ daysAgo: 1 }, { daysAgo: 0, weekly: true }]);
    await connectAndEnable();
    expect((await status()).state).toBe("waiting");

    const response = await copyNow();
    expect(response.status).toBe(200);

    const root = "VPS Backups/loomcast-localhost/database";
    const files = backupFiles();
    expect([...files.keys()].sort()).toEqual(
      [
        `${root}/daily/${handed[0]?.file}`,
        `${root}/daily/${handed[1]?.file}`,
        `${root}/weekly/${handed[1]?.file}`,
      ].sort(),
    );
    expect(
      files.get(`${root}/daily/${handed[1]?.file}`)?.equals(handed[1]?.body ?? Buffer.alloc(0)),
    ).toBe(true);

    const rows = await h.db.select().from(driveBackupUploads);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const body = handed.find((entry) => entry.file === row.name)?.body;
      expect(row.md5).toBe(
        createHash("md5")
          .update(body ?? "")
          .digest("hex"),
      );
      expect(row.origin).toBe("http://localhost:5173");
    }

    const after = await status();
    expect(after.state).toBe("ok");
    expect(after.folderPath).toBe("VPS Backups/loomcast-localhost/database/");
    expect(after.inDrive).toEqual({ daily: 2, weekly: 1, bytes: 120_000 });
    expect(after.newestOnServer?.name).toBe(handed[1]?.file);

    // A second pass copies nothing again.
    await copyNow();
    expect(await h.db.select().from(driveBackupUploads)).toHaveLength(3);
  });

  it("only copies listed encrypted files, never a plain dump", async () => {
    const dir = join(backupDir, "drive");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "loomcast-20261209T023000Z.dump"), randomBytes(1_000));
    const plain = {
      version: 1,
      files: [
        {
          file: "loomcast-20261209T023000Z.dump",
          at: "2026-12-09T02:30:00Z",
          bytes: 1_000,
          sha256: "a".repeat(64),
          weekly: false,
        },
      ],
    };
    await writeFile(join(dir, "index.json"), JSON.stringify(plain));
    expect((await h.connect()).status).toBe(302);
    // The list is unreadable, so copying still counts as configured but fails.
    expect((await setEnabled(true)).status).toBe(200);
    await copyNow();
    expect(backupFiles().size).toBe(0);
    const after = await status();
    expect(after.state).toBe("failing");
    expect(after.lastError?.code).toBe("manifest_unreadable");
  });

  it("keeps a backup whose bytes don't match the list off Drive, then copies it once fixed", async () => {
    const [entry] = await handOver([{ daysAgo: 0 }], { listedSha: () => "b".repeat(64) });
    await connectAndEnable();
    await copyNow();
    expect(backupFiles().size).toBe(0);
    expect((await status()).lastError?.code).toBe("checksum_mismatch");

    await writeFile(
      join(backupDir, "drive", "index.json"),
      JSON.stringify({
        version: 1,
        files: [
          {
            file: entry?.file,
            at: entry?.at,
            bytes: entry?.body.length,
            sha256: sha256(entry?.body ?? Buffer.alloc(0)),
            weekly: false,
          },
        ],
      }),
    );
    await copyNow();
    expect(backupFiles().size).toBe(1);
    const after = await status();
    expect(after.state).toBe("ok");
    expect(after.lastError).toBeNull();
    expect(await h.db.select().from(driveBackupFailures)).toHaveLength(0);
  });

  it("deletes a copy whose MD5 Drive reports differently and records no copy", async () => {
    await handOver([{ daysAgo: 0 }]);
    await connectAndEnable();
    h.google.knobs.corruptUploads = true;
    await copyNow();
    expect(backupFiles().size).toBe(0);
    expect(await h.db.select().from(driveBackupUploads)).toHaveLength(0);
    expect((await status()).lastError?.code).toBe("md5_mismatch");
  });

  it("keeps the newest 14 daily and 8 weekly copies in Drive", async () => {
    const entries = Array.from({ length: 16 }, (_, index) => ({
      daysAgo: 15 - index,
      weekly: index % 2 === 0,
      bytes: 2_000,
    }));
    const handed = await handOver(entries);
    await connectAndEnable();
    await copyNow();

    const files = [...backupFiles().keys()];
    const daily = files.filter((path) => path.includes("/daily/"));
    const weekly = files.filter((path) => path.includes("/weekly/"));
    expect(daily).toHaveLength(14);
    expect(weekly).toHaveLength(8);
    // The two oldest daily copies went.
    expect(daily.some((path) => path.endsWith(handed[0]?.file ?? "?"))).toBe(false);
    expect(daily.some((path) => path.endsWith(handed[1]?.file ?? "?"))).toBe(false);
    expect(daily.some((path) => path.endsWith(handed[2]?.file ?? "?"))).toBe(true);

    const after = await status();
    expect(after.inDrive.daily).toBe(14);
    expect(after.inDrive.weekly).toBe(8);
  });

  it("never deletes a copy that was moved out of the environment's folder", async () => {
    const handed = await handOver(
      Array.from({ length: 15 }, (_, index) => ({ daysAgo: 14 - index, bytes: 1_000 })),
    );
    await connectAndEnable();
    // Copy the oldest one first, then move it out of Loomcast's folder in Drive.
    await writeFile(
      join(backupDir, "drive", "index.json"),
      JSON.stringify({
        version: 1,
        files: [
          {
            file: handed[0]?.file,
            at: handed[0]?.at,
            bytes: 1_000,
            sha256: sha256(handed[0]?.body ?? Buffer.alloc(0)),
            weekly: false,
          },
        ],
      }),
    );
    await copyNow();
    const [oldest] = await h.db.select().from(driveBackupUploads);
    const file = h.google.files.get(oldest?.driveFileId ?? "");
    expect(file).toBeDefined();
    if (file !== undefined) file.parents = [h.google.strayFolder()];

    await handOver(
      Array.from({ length: 15 }, (_, index) => ({ daysAgo: 14 - index, bytes: 1_000 })).slice(1),
    );
    await copyNow();
    // Retention passed it, but it sits outside the folder: still in Drive, no longer tracked.
    expect(h.google.files.get(oldest?.driveFileId ?? "")?.trashed).toBe(false);
    const [row] = await h.db
      .select()
      .from(driveBackupUploads)
      .where(eq(driveBackupUploads.id, oldest?.id ?? ""));
    expect(row?.driveDeletedAt).not.toBeNull();
    expect((await status()).inDrive.daily).toBe(14);
  });

  it("never uses a Drive connection made on another environment", async () => {
    await handOver([{ daysAgo: 0 }]);
    await connectAndEnable();
    await h.db.update(driveConnections).set({ origin: "https://loomcast.prabhavalabs.com" });
    await h.deps.scheduler.ensureRecurring();
    await h.drain();
    expect(backupFiles().size).toBe(0);
    const after = await status();
    expect(after.state).toBe("disconnected");
    expect(after.folderPath).toBeNull();
  });

  it("alerts when a backup taken hours ago still isn't in Drive", async () => {
    const [entry] = await handOver([{ daysAgo: 1 }]);
    await connectAndEnable();
    h.google.knobs.corruptUploads = true;
    await copyNow();
    const late = alerts.filter((alert) => alert.key === "backup.drive_late");
    expect(late).toHaveLength(1);
    expect(late[0]?.message).toContain(entry?.file ?? "?");
    expect(late[0]?.message).toContain("didn't match");
  });

  it("raises no alert once the backup is in Drive", async () => {
    await handOver([{ daysAgo: 1 }]);
    await connectAndEnable();
    await copyNow();
    expect(backupFiles().size).toBe(1);
    expect(alerts.filter((alert) => alert.key === "backup.drive_late")).toHaveLength(0);
  });

  it("counts another encryption of a backup already in Drive as copied", async () => {
    const [entry] = await handOver([{ daysAgo: 1 }]);
    await connectAndEnable();
    await copyNow();
    expect(backupFiles().size).toBe(1);
    // The backup service hands the same dump over again, encrypted anew.
    const again = randomBytes(30_000);
    await writeFile(join(backupDir, "drive", entry?.file ?? "?"), again);
    await writeFile(
      join(backupDir, "drive", "index.json"),
      JSON.stringify({
        version: 1,
        files: [
          {
            file: entry?.file,
            at: entry?.at,
            bytes: again.length,
            sha256: sha256(again),
            weekly: false,
          },
        ],
      }),
    );
    await copyNow();
    expect(backupFiles().size).toBe(1);
    expect(alerts.filter((alert) => alert.key === "backup.drive_late")).toHaveLength(0);
  });
});
