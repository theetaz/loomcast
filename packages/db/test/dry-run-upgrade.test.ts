import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { dryRunPermalink } from "@loomcast/contracts";
import { expect, it } from "vitest";
import { migrate } from "../src/migrate";
import { publishAttempts, scheduledPosts } from "../src/schema";
import { createTestDb } from "../src/testing";
import {
  insertActiveChannel,
  insertContentItem,
  insertPost,
  insertUser,
  insertWorkspace,
} from "./fixtures";
import { migrateFolder, migrationsUpTo } from "./upgrade";

it("repairs only completed simulations with a matching final attempt", async () => {
  const test = await createTestDb({ empty: true });
  const folder = migrationsUpTo("0037_add_drive_backup_uploads");
  try {
    await migrateFolder(test.url, folder);
    const db = test.db;
    const user = await insertUser(db);
    const workspace = await insertWorkspace(db, user.id);
    const channel = await insertActiveChannel(db, { workspaceId: workspace.id });
    const cases = ["simulation", "live", "queued", "earlier attempt", "external id", "unfinished"];
    const ids = new Map<string, string>();
    for (const kind of cases) {
      const { item, version } = await insertContentItem(db, {
        workspaceId: workspace.id,
        createdBy: user.id,
      });
      const id = randomUUID();
      ids.set(kind, id);
      const queued = kind === "queued";
      await insertPost(db, {
        id,
        itemId: item.id,
        versionId: version.id,
        channelId: channel.id,
        status: queued ? "queued" : "published",
        dryRun: false,
        attempts: queued ? 0 : kind === "earlier attempt" ? 2 : 1,
        publishedAt: queued ? null : new Date(),
        externalId: kind === "external id" ? "real-id" : null,
        permalink: queued
          ? null
          : kind === "live"
            ? "https://example.com/post"
            : dryRunPermalink("instagram", id),
      });
      if (!queued)
        await db.insert(publishAttempts).values({
          postId: id,
          attempt: 1,
          adapter: "instagram",
          dryRun: kind !== "live",
          startedAt: new Date(),
          finishedAt: kind === "unfinished" ? null : new Date(),
        });
    }
    await migrate(test.url);
    await migrate(test.url);
    const rows = await db.select().from(scheduledPosts);
    expect(rows.filter((row) => row.dryRun).map((row) => row.id)).toEqual([ids.get("simulation")]);
    expect(rows.find((row) => row.id === ids.get("queued"))?.status).toBe("queued");
  } finally {
    await test.drop();
    rmSync(folder, { recursive: true, force: true });
  }
});
