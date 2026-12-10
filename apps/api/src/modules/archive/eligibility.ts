import type { ArchiveUsageRow } from "@loomcast/db";

// What an archive run may move, decided per stored object. Objects are deduplicated, so every
// asset sharing an object (its group) must agree before the object leaves the server.
//
// An asset is eligible when it is ready, at least one scheduled post uses it, every post that uses
// it is published (a post that published after failed attempts counts), the newest publish is at
// least `afterDays` old, its item has no post waiting or publishing, and it was not restored from
// Drive in the last `afterDays`. A studio file that no post uses rides along with the item media
// sent from it. Media of a failed, missed or cancelled post is kept whatever its age, until the
// owner decides (the "kept on server" list).

export const DAY_MS = 24 * 60 * 60_000;

export interface ArchivePolicy {
  now: Date;
  afterDays: number;
  minBytes: number;
  /** Null: every workspace. */
  workspaceIds: readonly string[] | null;
}

export interface ArchiveGroup {
  storageKey: string;
  workspaceId: string;
  bytes: number;
  /** Every asset sharing the object. */
  members: ArchiveUsageRow[];
  /** The member the Drive file is named after: an item's asset, newest publish first. */
  primary: ArchiveUsageRow;
  /** The newest publish (or, for kept media, the newest scheduled time) of the group. */
  datedAt: Date | null;
}

export interface Classification {
  /** Groups a run may archive, oldest first. */
  eligible: ArchiveGroup[];
  /** Ready assets kept on the server because a post using them never went out. */
  kept: ArchiveUsageRow[];
}

function cutoffOf(policy: ArchivePolicy): number {
  return policy.now.getTime() - policy.afterDays * DAY_MS;
}

function inScope(row: ArchiveUsageRow, policy: ArchivePolicy): boolean {
  return policy.workspaceIds === null || policy.workspaceIds.includes(row.workspaceId);
}

/** Every post using it went out, long enough ago, and nothing waits on its item. */
export function isEligibleAsset(row: ArchiveUsageRow, policy: ArchivePolicy): boolean {
  const cutoff = cutoffOf(policy);
  return (
    row.status === "ready" &&
    row.used > 0 &&
    row.published === row.used &&
    row.kept === 0 &&
    row.open === 0 &&
    !row.itemHasOpenPost &&
    row.lastPublishedAt !== null &&
    row.lastPublishedAt.getTime() <= cutoff &&
    (row.restoredAt === null || row.restoredAt.getTime() <= cutoff)
  );
}

/** A post using it failed, was missed or cancelled, nothing waits on it, and it is old enough. */
export function isKeptAsset(row: ArchiveUsageRow, policy: ArchivePolicy): boolean {
  const newest = Math.max(row.lastPublishedAt?.getTime() ?? 0, row.lastScheduledAt?.getTime() ?? 0);
  return (
    row.status === "ready" &&
    row.itemId !== null &&
    row.used > 0 &&
    row.kept > 0 &&
    row.open === 0 &&
    !row.itemHasOpenPost &&
    row.bytes >= policy.minBytes &&
    newest <= cutoffOf(policy) &&
    inScope(row, policy)
  );
}

/** A studio file no post uses: it follows the item media made from it. */
function rides(row: ArchiveUsageRow): boolean {
  return row.kind === "studio" && row.used === 0 && row.status === "ready";
}

function done(row: ArchiveUsageRow): boolean {
  return row.status === "archived" || row.status === "discarded";
}

function groupsOf(rows: readonly ArchiveUsageRow[]): Map<string, ArchiveUsageRow[]> {
  const groups = new Map<string, ArchiveUsageRow[]>();
  for (const row of rows) {
    const members = groups.get(row.storageKey);
    if (members === undefined) {
      groups.set(row.storageKey, [row]);
    } else {
      members.push(row);
    }
  }
  return groups;
}

function newest(row: ArchiveUsageRow): number {
  return Math.max(row.lastPublishedAt?.getTime() ?? 0, row.lastScheduledAt?.getTime() ?? 0);
}

function groupOf(storageKey: string, members: ArchiveUsageRow[]): ArchiveGroup | null {
  const named = members
    .filter((member) => member.itemId !== null && member.status === "ready")
    .sort((a, b) => newest(b) - newest(a));
  const primary = named[0] ?? members.find((member) => member.status === "ready");
  if (primary === undefined) {
    return null;
  }
  const dated = Math.max(...members.map(newest));
  return {
    storageKey,
    workspaceId: primary.workspaceId,
    bytes: primary.bytes,
    members,
    primary,
    datedAt: dated > 0 ? new Date(dated) : null,
  };
}

/** Splits the usage rows into the groups a run may archive and the media kept on the server. */
export function classify(rows: readonly ArchiveUsageRow[], policy: ArchivePolicy): Classification {
  const eligible: ArchiveGroup[] = [];
  const kept: ArchiveUsageRow[] = [];
  for (const [storageKey, members] of groupsOf(rows)) {
    const ready = members.filter((member) => member.status === "ready");
    if (ready.length === 0) {
      continue;
    }
    const someEligible = members.some((member) => isEligibleAsset(member, policy));
    const allAgree = members.every(
      (member) => isEligibleAsset(member, policy) || rides(member) || done(member),
    );
    const bytes = ready[0]?.bytes ?? 0;
    if (
      someEligible &&
      allAgree &&
      bytes >= policy.minBytes &&
      ready.every((member) => inScope(member, policy))
    ) {
      const group = groupOf(storageKey, members);
      if (group !== null) {
        eligible.push(group);
      }
      continue;
    }
    for (const member of members) {
      if (isKeptAsset(member, policy)) {
        kept.push(member);
      }
    }
  }
  eligible.sort((a, b) => (a.datedAt?.getTime() ?? 0) - (b.datedAt?.getTime() ?? 0));
  return { eligible, kept };
}

/**
 * The groups of `assetIds` the owner chose to archive anyway (kept media). Each group must be
 * settled: every member ready with nothing waiting on its item, a studio file riding along, or
 * already archived. Returns the groups and the ids that cannot go, with why.
 */
export function chosenGroups(
  rows: readonly ArchiveUsageRow[],
  assetIds: readonly string[],
): { groups: ArchiveGroup[]; refused: { assetId: string; code: string; message: string }[] } {
  const wanted = new Set(assetIds);
  const groups: ArchiveGroup[] = [];
  const found = new Set<string>();
  const refused: { assetId: string; code: string; message: string }[] = [];
  for (const [storageKey, members] of groupsOf(rows)) {
    const chosen = members.filter((member) => wanted.has(member.id));
    if (chosen.length === 0) {
      continue;
    }
    for (const member of chosen) {
      found.add(member.id);
    }
    const settled = members.every(
      (member) =>
        done(member) ||
        rides(member) ||
        (member.status === "ready" && member.open === 0 && !member.itemHasOpenPost),
    );
    const group = settled ? groupOf(storageKey, members) : null;
    if (group === null) {
      for (const member of chosen) {
        refused.push({
          assetId: member.id,
          code: "in_use",
          message: "Another post or item still uses this file.",
        });
      }
      continue;
    }
    groups.push(group);
  }
  for (const assetId of assetIds) {
    if (!found.has(assetId)) {
      refused.push({ assetId, code: "not_ready", message: "The file is not on this server." });
    }
  }
  return { groups, refused };
}
