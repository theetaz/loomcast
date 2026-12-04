import { lstat, readdir, realpath, rm, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { type ResearchPlatform, researchExternalIdFromUrl } from "@loomcast/contracts";

// After every extraction, whether it succeeded, failed or was cancelled, the agent empties the
// post's item folder down to `meta.json` and `intel/` (spec 10a: research keeps no media). `cm
// extract --cleanup=all` does the same; this is the agent's own guarantee, so a `cm` that failed
// before its cleanup, or was stopped, leaves nothing behind either. Only a folder below
// `<cmRoot>/library` is touched, after `realpath`, and links are removed, never followed.

/** What an extracted item keeps. `.cm.lock` belongs to a run that holds the item. */
export const CLEANUP_KEEP = ["meta.json", "intel", ".cm.lock"] as const;

/** A lock older than this is stale (cm's own rule), so its item may be cleaned. */
export const ITEM_LOCK_STALE_MS = 2 * 60 * 60_000;

export interface CleanupResult {
  /** The item folder, relative to the workspace; null when there was none to clean. */
  readonly item: string | null;
  /** Entries removed from the item folder. */
  readonly removed: readonly string[];
  /** True when another run holds the item, so its media was left for later. */
  readonly busy: boolean;
}

/** The item could not be cleaned: it lies outside the library, or media is still there. */
export class CleanupError extends Error {
  override readonly name = "CleanupError";
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * Empties the item folder `itemRel` (`library/<platform>/<handle>/<id>`) down to
 * `CLEANUP_KEEP`. Nothing to do when it does not exist. Throws a `CleanupError` when the folder
 * is a link or resolves outside `<cmRoot>/library`, and when anything else is left afterwards.
 * An item another run holds (a fresh `.cm.lock`) is left as it is, with `busy`.
 */
export async function cleanupItem(cmRoot: string, itemRel: string): Promise<CleanupResult> {
  let library: string;
  try {
    library = await realpath(join(cmRoot, "library"));
  } catch (error) {
    if (isMissing(error)) return { item: null, removed: [], busy: false };
    throw error;
  }
  const dir = join(cmRoot, itemRel);
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(dir);
  } catch (error) {
    if (isMissing(error)) return { item: null, removed: [], busy: false };
    throw error;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new CleanupError(`${itemRel} is not a folder of the Content Machine library`);
  }
  const real = await realpath(dir);
  if (!isInside(library, real)) {
    throw new CleanupError(`${itemRel} resolves outside the Content Machine library`);
  }
  if (await heldByAnotherRun(real)) {
    return { item: itemRel, removed: [], busy: true };
  }

  const keep = new Set<string>(CLEANUP_KEEP);
  const removed: string[] = [];
  for (const name of await readdir(real)) {
    if (keep.has(name)) continue;
    try {
      // `rm` removes a link itself, never what it points at.
      await rm(join(real, name), { recursive: true, force: true });
      removed.push(name);
    } catch {
      // Checked below: whatever is left fails the cleanup.
    }
  }
  const left = (await readdir(real)).filter((name) => !keep.has(name));
  if (left.length > 0) {
    throw new CleanupError(
      `${left.length} file${left.length === 1 ? " is" : "s are"} still in ${itemRel}: ${left.slice(0, 5).join(", ")}`,
    );
  }
  return { item: itemRel, removed: removed.sort(), busy: false };
}

/** Whether a fresh `.cm.lock` says another run is using the item now. */
async function heldByAnotherRun(dir: string): Promise<boolean> {
  try {
    const lock = await stat(join(dir, ".cm.lock"));
    return Date.now() - lock.mtimeMs < ITEM_LOCK_STALE_MS;
  } catch {
    return false;
  }
}

/**
 * The item folder of a post link when cm did not report one (it failed or was stopped):
 * `library/<platform>/<handle>/<id>` for the link's post id, in any handle folder, as cm names it
 * (the id, or the id in lowercase). Null when there is none.
 */
export async function findItemOfUrl(
  cmRoot: string,
  platform: ResearchPlatform,
  url: string,
): Promise<string | null> {
  const id = researchExternalIdFromUrl(platform, url);
  if (id === null || !/^[A-Za-z0-9._-]{1,200}$/.test(id) || /^\.+$/.test(id)) return null;
  const base = join("library", platform);
  let handles: string[];
  try {
    handles = await readdir(join(cmRoot, base));
  } catch {
    return null;
  }
  for (const handle of handles.sort()) {
    for (const name of new Set([id, id.toLowerCase()])) {
      const rel = join(base, handle, name);
      try {
        const info = await lstat(join(cmRoot, rel));
        // A link is returned too: cleaning it then fails the job instead of following it.
        if (info.isDirectory() || info.isSymbolicLink()) return rel.split(sep).join("/");
      } catch {
        // Not this handle.
      }
    }
  }
  return null;
}
