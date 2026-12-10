import { ARCHIVE_KINDS, type AssetKind, type AssetStatus } from "@loomcast/contracts";
import { lte, sql } from "drizzle-orm";
import type { Database } from "../client";
import { type DriveOAuthStateRow, driveOAuthStates } from "../schema";

// Queries of the Google Drive archive: single use of Drive sign-in states, and the usage of every
// archivable asset by scheduled posts, which decides what a run may move.

/** Anything with the query builders and raw queries: a transaction, or the database. */
export type ArchiveExecutor = Pick<Database, "execute" | "delete" | "select">;

function at(now: Date | undefined) {
  return now === undefined ? sql`now()` : sql`${now.toISOString()}::timestamptz`;
}

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value : new Date(String(value));
}

function toBuffer(value: unknown): Buffer | null {
  if (value === null || value === undefined) {
    return null;
  }
  return Buffer.isBuffer(value) ? value : Buffer.from(value as Uint8Array);
}

/** A uuid array literal (`{a,b}`) for one parameter: drizzle would spread a JS array. */
function uuidArray(ids: readonly string[]): string {
  return `{${ids.join(",")}}`;
}

export interface ConsumeDriveOAuthStateInput {
  /** SHA-256 of the state the callback received, lowercase hex. */
  stateHash: string;
  /** The signed-in user of the callback; a state started by someone else is not consumed. */
  userId: string;
  now?: Date;
}

export type ConsumedDriveOAuthState =
  | { ok: true; row: DriveOAuthStateRow }
  | { ok: false; reason: "expired" | "invalid" };

/**
 * Consumes the Drive sign-in state with `stateHash`, once: it must belong to `userId`, be unused
 * and not have expired. Returns the row as it was, with its PKCE verifier still sealed, and leaves
 * it used with the verifier cleared. Otherwise says whether the state merely expired (`expired`)
 * or is unknown, used or another user's (`invalid`). Concurrent callbacks consume it at most once.
 */
export async function consumeDriveOAuthState(
  db: ArchiveExecutor,
  input: ConsumeDriveOAuthStateInput,
): Promise<ConsumedDriveOAuthState> {
  const now = at(input.now);
  const result = await db.execute<Record<string, unknown>>(sql`
    update drive_oauth_states as updated
    set used_at = ${now}, pkce_ciphertext = null, pkce_nonce = null, key_version = null
    from (
      select id, pkce_ciphertext, pkce_nonce, key_version
      from drive_oauth_states
      where state_hash = ${input.stateHash}
        and user_id = ${input.userId}
        and used_at is null
        and expires_at > ${now}
      for update
    ) as old
    where updated.id = old.id
    returning updated.id, updated.state_hash, updated.user_id, updated.origin,
      updated.redirect_uri, old.pkce_ciphertext, old.pkce_nonce, old.key_version,
      updated.expires_at, updated.used_at, updated.created_at
  `);
  const [raw] = result.rows;
  if (raw !== undefined) {
    return {
      ok: true,
      row: {
        id: String(raw.id),
        stateHash: String(raw.state_hash),
        userId: String(raw.user_id),
        origin: String(raw.origin),
        redirectUri: String(raw.redirect_uri),
        pkceCiphertext: toBuffer(raw.pkce_ciphertext),
        pkceNonce: toBuffer(raw.pkce_nonce),
        keyVersion: raw.key_version === null ? null : Number(raw.key_version),
        expiresAt: toDate(raw.expires_at) as Date,
        usedAt: toDate(raw.used_at),
        createdAt: toDate(raw.created_at) as Date,
      },
    };
  }
  const expired = await db.execute<{ expired: boolean }>(sql`
    select true as expired from drive_oauth_states
    where state_hash = ${input.stateHash}
      and user_id = ${input.userId}
      and used_at is null
      and expires_at <= ${now}
    limit 1
  `);
  return { ok: false, reason: expired.rows.length > 0 ? "expired" : "invalid" };
}

/** Deletes Drive sign-in states that expired at or before `now`, used or not. */
export async function purgeExpiredDriveOAuthStates(
  db: ArchiveExecutor,
  options: { now?: Date } = {},
): Promise<number> {
  const deleted = await db
    .delete(driveOAuthStates)
    .where(lte(driveOAuthStates.expiresAt, at(options.now)))
    .returning({ id: driveOAuthStates.id });
  return deleted.length;
}

/**
 * One archivable asset (`ARCHIVE_KINDS`) with how scheduled posts use it. A post uses an asset when
 * its version's render or composed media is that asset. Every asset sharing the stored object of a
 * ready one is listed, whatever its status, so a run can treat the object's group as a whole.
 */
export interface ArchiveUsageRow {
  id: string;
  workspaceId: string;
  itemId: string | null;
  kind: AssetKind;
  status: AssetStatus;
  storageKey: string;
  filename: string;
  mime: string;
  bytes: number;
  sha256: string;
  durationMs: number | null;
  /** Posts whose version uses it. */
  used: number;
  /** Of those, `published` (including one that published after failed attempts). */
  published: number;
  /** Of those, `failed`, `missed` or `cancelled`. */
  kept: number;
  /** Of those, `planned`, `queued` or `publishing`. */
  open: number;
  lastPublishedAt: Date | null;
  /** The newest time any post using it was scheduled for. */
  lastScheduledAt: Date | null;
  /** The item has a post waiting or publishing, whatever version it will use. */
  itemHasOpenPost: boolean;
  /** When the asset was last restored from Drive, from its archive row. */
  restoredAt: Date | null;
}

/**
 * The usage of every archivable asset whose stored object a ready archivable asset holds (and of
 * the other assets sharing those objects). `workspaceIds` limits it to those workspaces.
 */
export async function selectArchiveUsage(
  db: ArchiveExecutor,
  options: { workspaceIds?: readonly string[] | null; assetIds?: readonly string[] } = {},
): Promise<ArchiveUsageRow[]> {
  const kinds = sql.join(
    ARCHIVE_KINDS.map((kind) => sql`${kind}`),
    sql`, `,
  );
  const workspaceFilter =
    options.workspaceIds === undefined || options.workspaceIds === null
      ? sql``
      : sql`and k.workspace_id = any(${uuidArray(options.workspaceIds)}::uuid[])`;
  const assetFilter =
    options.assetIds === undefined
      ? sql``
      : sql`and k.id = any(${uuidArray(options.assetIds)}::uuid[])`;
  const result = await db.execute<Record<string, unknown>>(sql`
    select a.id, a.workspace_id, a.item_id, a.kind, a.status, a.storage_key, a.filename, a.mime,
      a.bytes, a.sha256, a.duration_ms,
      coalesce(u.used, 0) as used, coalesce(u.published, 0) as published,
      coalesce(u.kept, 0) as kept, coalesce(u.open, 0) as open,
      u.last_published_at, u.last_scheduled_at,
      exists (
        select 1 from scheduled_posts op
        where op.item_id = a.item_id and op.status in ('planned', 'queued', 'publishing')
      ) as item_has_open_post,
      archive.restored_at
    from assets a
    left join asset_archives archive on archive.asset_id = a.id
    left join lateral (
      select count(*)::int as used,
        (count(*) filter (where p.status = 'published'))::int as published,
        (count(*) filter (where p.status in ('failed', 'missed', 'cancelled')))::int as kept,
        (count(*) filter (where p.status in ('planned', 'queued', 'publishing')))::int as open,
        max(p.published_at) as last_published_at,
        max(p.scheduled_at) as last_scheduled_at
      from scheduled_posts p
      join content_versions v on v.id = p.version_id
      where a.item_id is not null
        and p.item_id = a.item_id
        and (
          v.render_asset_id = a.id
          or v.media @> jsonb_build_array(jsonb_build_object('assetId', a.id::text))
        )
    ) u on true
    where a.kind in (${kinds})
      and a.status <> 'failed'
      and a.storage_key in (
        select k.storage_key from assets k
        where k.status = 'ready' and k.kind in (${kinds}) ${workspaceFilter} ${assetFilter}
      )
    order by a.storage_key, a.id
  `);
  return result.rows.map((raw) => ({
    id: String(raw.id),
    workspaceId: String(raw.workspace_id),
    itemId: raw.item_id === null ? null : String(raw.item_id),
    kind: raw.kind as AssetKind,
    status: raw.status as AssetStatus,
    storageKey: String(raw.storage_key),
    filename: String(raw.filename),
    mime: String(raw.mime),
    bytes: Number(raw.bytes),
    sha256: String(raw.sha256),
    durationMs: raw.duration_ms === null ? null : Number(raw.duration_ms),
    used: Number(raw.used),
    published: Number(raw.published),
    kept: Number(raw.kept),
    open: Number(raw.open),
    lastPublishedAt: toDate(raw.last_published_at),
    lastScheduledAt: toDate(raw.last_scheduled_at),
    itemHasOpenPost: raw.item_has_open_post === true,
    restoredAt: toDate(raw.restored_at),
  }));
}
