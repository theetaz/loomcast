import {
  type CreateStudioSourceRequest,
  normalizeReferenceUrl,
  STUDIO_LIMITS,
} from "@loomcast/contracts";
import { assets, type StudioProjectRow, type StudioSourceRow, studioSources } from "@loomcast/db";
import { and, count, eq } from "drizzle-orm";
import type { Transaction } from "../../lib/db";
import { conflict, validationFailed } from "../../lib/errors";
import { actorUserId, type StudioActor } from "./actor";
import type { StudioContext } from "./context";

export interface InsertedSource {
  row: StudioSourceRow;
  /** False when the project already had the link. */
  created: boolean;
}

/** A link's title until a tool finds the post's account: its host and path, without `www.`. */
function linkTitle(url: string): string {
  const parsed = new URL(url);
  const title = `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/$/, "")}`;
  return title.slice(0, STUDIO_LIMITS.sourceTitle);
}

const invalid = (path: string, message: string) => validationFailed([{ path, message }]);

/**
 * Adds a source to a project in `tx`: a public post link (stored normalised, once per project),
 * or a ready `reference_media` asset of the project's workspace.
 */
export async function insertSourceTx(
  _ctx: StudioContext,
  tx: Transaction,
  project: StudioProjectRow,
  input: CreateStudioSourceRequest,
  actor: StudioActor,
): Promise<InsertedSource> {
  const base = {
    studioProjectId: project.id,
    workspaceId: project.workspaceId,
    createdBy: actorUserId(actor),
  };
  if ("url" in input) {
    const { url, platform } = normalizeReferenceUrl(input.url);
    const [existing] = await tx
      .select()
      .from(studioSources)
      .where(and(eq(studioSources.studioProjectId, project.id), eq(studioSources.url, url)))
      .limit(1);
    if (existing !== undefined) return { row: existing, created: false };
    await requireRoom(tx, project.id);
    const [row] = await tx
      .insert(studioSources)
      .values({ ...base, kind: "link", url, platform, title: linkTitle(url) })
      .returning();
    if (row === undefined) throw new Error("the source was not inserted");
    return { row, created: true };
  }
  if ("assetId" in input) {
    const [asset] = await tx
      .select({ id: assets.id })
      .from(assets)
      .where(
        and(
          eq(assets.id, input.assetId),
          eq(assets.workspaceId, project.workspaceId),
          eq(assets.kind, "reference_media"),
          eq(assets.status, "ready"),
        ),
      )
      .limit(1);
    if (asset === undefined) {
      throw invalid("assetId", "No ready uploaded reference file with that id in this workspace");
    }
    await requireRoom(tx, project.id);
    const [row] = await tx
      .insert(studioSources)
      .values({ ...base, kind: "upload", assetId: asset.id, title: input.title })
      .returning();
    if (row === undefined) throw new Error("the source was not inserted");
    return { row, created: true };
  }
  throw invalid("", "This kind of source cannot be added yet");
}

/** 409 once a project holds `STUDIO_LIMITS.sourcesPerProject` sources. */
async function requireRoom(tx: Transaction, studioProjectId: string): Promise<void> {
  const [row] = await tx
    .select({ total: count() })
    .from(studioSources)
    .where(eq(studioSources.studioProjectId, studioProjectId));
  if ((row?.total ?? 0) >= STUDIO_LIMITS.sourcesPerProject) {
    throw conflict(`A project holds at most ${STUDIO_LIMITS.sourcesPerProject} sources.`, {
      reason: "too_many_sources",
    });
  }
}
