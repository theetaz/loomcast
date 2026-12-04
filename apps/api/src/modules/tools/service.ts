import { createHash } from "node:crypto";
import {
  type ActorKind,
  isRunnableTool,
  type ProgressStep,
  type ToolCatalog,
  type ToolCatalogInput,
  type ToolCatalogResponse,
  ToolCatalogSchema,
  type ToolCatalogSource,
  type ToolCatalogUsage,
  toolArgsJsonSchema,
  toolCatalogChecksumInput,
} from "@loomcast/contracts";
import { contentProgress, type Database, toolCatalogs } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { audit } from "../../lib/audit";
import type { EventBus } from "../../lib/bus";
import { afterCommit, transaction } from "../../lib/db";
import { validationFailed } from "../../lib/errors";
import { issueDetails } from "../../lib/http";

/** Who publishes a catalogue: a user's MCP token (`id` is the token) or a signed-in user. */
export interface ToolCatalogActor {
  kind: ActorKind;
  id: string | null;
  userId: string | null;
  ip?: string | null;
}

export interface PublishToolCatalogResult {
  source: ToolCatalogSource;
  version: string;
  checksum: string;
  /** False when the stored catalogue already had this checksum: nothing was written. */
  changed: boolean;
  publishedAt: string;
}

/** The stored catalogue's identity, for `tool.list`. */
export interface ToolCatalogState {
  source: ToolCatalogSource;
  version: string | null;
  checksum: string | null;
  publishedAt: string | null;
}

export interface ToolCatalogService {
  /**
   * Replaces the catalogue of its source. The checksum is the SHA-256 of
   * `toolCatalogChecksumInput(catalog)`; a `checksum` that differs is refused with 400
   * `validation_failed`, so a catalogue mangled on the way is never stored. The same checksum as
   * the stored one changes nothing. A change publishes `tools.catalog.published`.
   */
  publish(
    catalog: ToolCatalogInput,
    checksum: string | undefined,
    actor: ToolCatalogActor,
  ): Promise<PublishToolCatalogResult>;
  /**
   * The catalogue as served: each tool with whether it runs from the platform, its arguments as
   * JSON Schema when it does and, for a workspace, how that workspace's progress used it. Null
   * before the first publish.
   */
  catalog(workspaceId?: string): Promise<ToolCatalogResponse>;
  /** The stored catalogue's version, checksum and publish time (nulls before the first). */
  state(): Promise<ToolCatalogState>;
}

/** SHA-256 (lowercase hex) of the UTF-8 bytes of `toolCatalogChecksumInput(catalog)`. */
export function toolCatalogChecksum(catalog: ToolCatalog): string {
  return createHash("sha256").update(toolCatalogChecksumInput(catalog), "utf8").digest("hex");
}

/** The source served in phase 1. */
const SOURCE: ToolCatalogSource = "content-machine";

/** A tool's command path, the name progress reports use for it: `cm.reel.check` → `cm reel check`. */
function commandPath(id: string): string {
  return id.replaceAll(".", " ");
}

/**
 * The catalogue tool a reported tool name ran: the longest command path the name starts with, on
 * a word boundary (`cm reel check out.mp4` → `cm.reel.check`). Null when none matches.
 */
export function matchToolName(name: string, ids: readonly string[]): string | null {
  const words = name.trim().split(/\s+/);
  let best: string | null = null;
  let bestLength = 0;
  for (const id of ids) {
    const path = commandPath(id).split(" ");
    if (path.length <= bestLength || path.length > words.length) continue;
    if (path.every((word, index) => words[index] === word)) {
      best = id;
      bestLength = path.length;
    }
  }
  return best;
}

/** How each tool was used by the rows' steps: items and the last time, by tool id. */
export function toolUsage(
  rows: readonly { itemId: string; steps: readonly ProgressStep[]; reportedAt: Date }[],
  ids: readonly string[],
): Map<string, ToolCatalogUsage> {
  const byTool = new Map<string, { items: Set<string>; last: number }>();
  for (const row of rows) {
    for (const step of row.steps) {
      if (step.tool === null || step.tool === undefined) continue;
      const id = matchToolName(step.tool, ids);
      if (id === null) continue;
      const at = step.finishedAt ?? step.startedAt;
      const time = at === null ? row.reportedAt.getTime() : Date.parse(at);
      const entry = byTool.get(id) ?? { items: new Set<string>(), last: 0 };
      entry.items.add(row.itemId);
      entry.last = Math.max(entry.last, time);
      byTool.set(id, entry);
    }
  }
  return new Map(
    [...byTool].map(([id, entry]) => [
      id,
      { items: entry.items.size, lastUsedAt: new Date(entry.last).toISOString() },
    ]),
  );
}

export function createToolCatalogService(deps: {
  db: Database;
  bus: EventBus;
}): ToolCatalogService {
  const { db, bus } = deps;

  async function stored() {
    const [row] = await db
      .select()
      .from(toolCatalogs)
      .where(eq(toolCatalogs.source, SOURCE))
      .limit(1);
    return row ?? null;
  }

  return {
    async publish(input, checksum, actor) {
      const parsed = ToolCatalogSchema.safeParse(input);
      if (!parsed.success) {
        throw validationFailed(issueDetails(parsed.error), "The tool catalogue is not valid.");
      }
      const catalog = parsed.data;
      const computed = toolCatalogChecksum(catalog);
      if (checksum !== undefined && checksum !== computed) {
        throw validationFailed(
          [{ path: "checksum", message: `The catalogue as received has checksum ${computed}` }],
          "The checksum does not match the catalogue.",
        );
      }
      return transaction(db, async (tx) => {
        const [current] = await tx
          .select()
          .from(toolCatalogs)
          .where(eq(toolCatalogs.source, catalog.source))
          .for("update");
        if (current !== undefined && current.checksum === computed) {
          return {
            source: catalog.source,
            version: current.version,
            checksum: computed,
            changed: false,
            publishedAt: current.publishedAt.toISOString(),
          };
        }
        const values = {
          source: catalog.source,
          version: catalog.version,
          checksum: computed,
          catalog,
          publishedByUser: actor.userId,
          publishedByToken: actor.kind === "token" ? actor.id : null,
          publishedAt: new Date(),
        };
        const [row] = await tx
          .insert(toolCatalogs)
          .values(values)
          .onConflictDoUpdate({ target: toolCatalogs.source, set: values })
          .returning();
        if (row === undefined) {
          throw new Error("tool catalogue was not stored");
        }
        await audit(tx, {
          actorKind: actor.kind,
          actorId: actor.id,
          action: "tool_catalog.published",
          targetType: "tool_catalog",
          targetId: row.id,
          data: {
            source: catalog.source,
            version: catalog.version,
            checksum: computed,
            tools: catalog.tools.length,
          },
          ip: actor.ip ?? null,
        });
        afterCommit(tx, () =>
          bus.publish({ type: "tools.catalog.published", payload: { version: catalog.version } }),
        );
        return {
          source: catalog.source,
          version: row.version,
          checksum: computed,
          changed: true,
          publishedAt: row.publishedAt.toISOString(),
        };
      });
    },

    async catalog(workspaceId) {
      const row = await stored();
      if (row === null) {
        return { catalog: null };
      }
      const { catalog } = row;
      let usage: Map<string, ToolCatalogUsage> | null = null;
      if (workspaceId !== undefined) {
        const rows = await db
          .select({
            itemId: contentProgress.itemId,
            steps: contentProgress.steps,
            reportedAt: contentProgress.reportedAt,
          })
          .from(contentProgress)
          .where(eq(contentProgress.workspaceId, workspaceId));
        usage = toolUsage(
          rows,
          catalog.tools.map((tool) => tool.id),
        );
      }
      return {
        catalog: {
          source: catalog.source,
          version: row.version,
          checksum: row.checksum,
          publishedAt: row.publishedAt.toISOString(),
          groups: catalog.groups,
          tools: catalog.tools.map((tool) => {
            const runnable = isRunnableTool(tool.id);
            return {
              ...tool,
              runnable,
              argsSchema: isRunnableTool(tool.id) ? toolArgsJsonSchema(tool.id) : null,
              usage: usage === null ? null : (usage.get(tool.id) ?? { items: 0, lastUsedAt: null }),
            };
          }),
          dependencies: catalog.dependencies,
        },
      };
    },

    async state() {
      const row = await stored();
      return {
        source: SOURCE,
        version: row?.version ?? null,
        checksum: row?.checksum ?? null,
        publishedAt: row?.publishedAt.toISOString() ?? null,
      };
    },
  };
}
