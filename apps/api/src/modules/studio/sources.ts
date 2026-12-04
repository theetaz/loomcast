import {
  type CreateStudioSourceRequest,
  IdSchema,
  type JsonObject,
  normalizeReferenceUrl,
  STUDIO_LIMITS,
  type StudioSource,
  type StudioSourceFacts,
  StudioSourceFactsSchema,
} from "@loomcast/contracts";
import {
  assets,
  contentItems,
  kbEntries,
  type StudioProjectRow,
  type StudioSourceRow,
  studioSources,
} from "@loomcast/db";
import { and, count, eq } from "drizzle-orm";
import { type Transaction, transaction } from "../../lib/db";
import { conflict, notFound, validationFailed } from "../../lib/errors";
import { actorUserId, type StudioActor } from "./actor";
import type { StudioContext } from "./context";
import { toStudioSource } from "./mappers";
import { writableProject } from "./projects";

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
  if ("itemId" in input) {
    const [item] = await tx
      .select({ id: contentItems.id, title: contentItems.title })
      .from(contentItems)
      .where(
        and(eq(contentItems.id, input.itemId), eq(contentItems.workspaceId, project.workspaceId)),
      )
      .limit(1);
    if (item === undefined) {
      throw invalid("itemId", "No content item with that id in this workspace");
    }
    const existing = await findSource(tx, project.id, eq(studioSources.itemId, item.id));
    if (existing !== null) return { row: existing, created: false };
    await requireRoom(tx, project.id);
    const [row] = await tx
      .insert(studioSources)
      .values({
        ...base,
        kind: "library_item",
        itemId: item.id,
        title: item.title.slice(0, STUDIO_LIMITS.sourceTitle),
      })
      .returning();
    if (row === undefined) throw new Error("the source was not inserted");
    return { row, created: true };
  }
  const [entry] = await tx
    .select({ id: kbEntries.id, title: kbEntries.title, sourceUrl: kbEntries.sourceUrl })
    .from(kbEntries)
    .where(
      and(
        eq(kbEntries.id, input.kbEntryId),
        eq(kbEntries.workspaceId, project.workspaceId),
        eq(kbEntries.kind, "reference"),
      ),
    )
    .limit(1);
  if (entry === undefined) {
    throw invalid("kbEntryId", "No Knowledge reference with that id in this workspace");
  }
  const existing = await findSource(tx, project.id, eq(studioSources.kbEntryId, entry.id));
  if (existing !== null) return { row: existing, created: false };
  await requireRoom(tx, project.id);
  const [row] = await tx
    .insert(studioSources)
    .values({
      ...base,
      kind: "reference",
      kbEntryId: entry.id,
      title: entry.title.slice(0, STUDIO_LIMITS.sourceTitle),
    })
    .returning();
  if (row === undefined) throw new Error("the source was not inserted");
  return { row, created: true };
}

async function findSource(
  tx: Transaction,
  studioProjectId: string,
  where: ReturnType<typeof eq>,
): Promise<StudioSourceRow | null> {
  const [row] = await tx
    .select()
    .from(studioSources)
    .where(and(eq(studioSources.studioProjectId, studioProjectId), where))
    .limit(1);
  return row ?? null;
}

export const sourceNotFound = () => notFound("No studio source has that id.");

/** A source row, or null. */
export async function findSourceRow(
  executor: Pick<Transaction, "select">,
  id: string,
): Promise<StudioSourceRow | null> {
  if (!IdSchema.safeParse(id).success) return null;
  const [row] = await executor.select().from(studioSources).where(eq(studioSources.id, id));
  return row ?? null;
}

export interface SourcesService {
  /**
   * Adds a source to a project: a public post link, a ready uploaded `reference_media` asset, a
   * Library item or a Knowledge reference of its workspace. The same link, item or reference again
   * returns the existing source (`created: false`). No tool runs.
   */
  create(
    studioProjectId: string,
    input: CreateStudioSourceRequest,
    actor: StudioActor,
  ): Promise<{ source: StudioSource; created: boolean }>;
  /** Removes a source; its runs stay, without the source. 404 for an unknown source. */
  delete(id: string, actor: StudioActor): Promise<void>;
}

export function createSourcesService(ctx: StudioContext): SourcesService {
  return {
    async create(studioProjectId, input, actor) {
      return transaction(ctx.db, async (tx) => {
        const project = await writableProject(tx, studioProjectId);
        const { row, created } = await insertSourceTx(ctx, tx, project, input, actor);
        if (created) await ctx.changes.source(tx, project.workspaceId, project.id);
        return { source: toStudioSource(row), created };
      });
    },

    async delete(id, _actor) {
      await transaction(ctx.db, async (tx) => {
        const row = await findSourceRow(tx, id);
        if (row === null) throw sourceNotFound();
        await writableProject(tx, row.studioProjectId);
        await tx.delete(studioSources).where(eq(studioSources.id, id));
        await ctx.changes.source(tx, row.workspaceId, row.studioProjectId);
      });
    },
  };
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

/** Where a tool's `data` names a fact under another key. */
const FACT_ALIASES: Record<string, keyof StudioSourceFacts> = { id: "postId" };

/** The facts of a run's `data` a source keeps; anything unknown or malformed is dropped. */
export function factsFromRunData(data: JsonObject): StudioSourceFacts {
  const shape = StudioSourceFactsSchema.shape;
  const facts: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    const name = FACT_ALIASES[key] ?? key;
    if (!(name in shape)) continue;
    const parsed = shape[name as keyof typeof shape].safeParse(value);
    if (parsed.success && parsed.data !== undefined) facts[name] = parsed.data;
  }
  return facts as StudioSourceFacts;
}

/**
 * Merges what a succeeded run measured into its source's facts. A link still titled by its address
 * takes the account's handle as its title. True when the source changed.
 */
export async function mergeSourceFactsTx(
  tx: Transaction,
  sourceId: string,
  data: JsonObject,
): Promise<boolean> {
  const facts = factsFromRunData(data);
  if (Object.keys(facts).length === 0) return false;
  const [source] = await tx
    .select()
    .from(studioSources)
    .where(eq(studioSources.id, sourceId))
    .for("update");
  if (source === undefined) return false;
  const retitle =
    facts.handle !== undefined &&
    source.kind === "link" &&
    source.url !== null &&
    source.title === linkTitle(source.url);
  await tx
    .update(studioSources)
    .set({
      facts: { ...source.facts, ...facts },
      ...(retitle ? { title: `@${facts.handle}` } : {}),
    })
    .where(eq(studioSources.id, sourceId));
  return true;
}
