import { researchAccounts, researchPostIntel, researchVideos } from "@loomcast/db";
import { eq } from "drizzle-orm";
import { transaction } from "../../lib/db";
import { conflict } from "../../lib/errors";
import type { KbActor } from "../kb/service";
import type { StudioActor } from "../studio/actor";
import { archivedWorkspace, isId, type ResearchContext } from "./context";
import { analysisOf } from "./scans";

/** The tag every reference saved from Research carries. */
export const RESEARCH_REFERENCE_TAG = "research";

export interface KnowledgeService {
  /**
   * "Save to Knowledge" (`research.posts.toKnowledge`): the workspace's reference entry for the
   * post's link, made when there is none (titled after the page and the hook or caption, tagged
   * `research`, with the analysis read from the post's intel when it has one), or the one the
   * workspace already has (`created: false`). 409 `no_link` for a post without a link; 409
   * `archived` in an archived workspace. Null for no post.
   */
  toKnowledge(
    id: string,
    actor: StudioActor,
  ): Promise<{ entryId: string; created: boolean } | null>;
}

function kbActor(actor: StudioActor, fallbackUserId: string): KbActor {
  if (actor.kind === "user")
    return { kind: "user", id: actor.userId, userId: actor.userId, via: "ui" };
  if (actor.kind === "token") {
    return { kind: "token", id: actor.tokenId, userId: actor.userId, via: "mcp" };
  }
  return { kind: "user", id: fallbackUserId, userId: fallbackUserId, via: "hook" };
}

export function createKnowledgeService(ctx: ResearchContext): KnowledgeService {
  return {
    async toKnowledge(id, actor) {
      if (!isId(id)) return null;
      return transaction(ctx.db, async (tx) => {
        const [found] = await tx
          .select({
            post: researchVideos,
            handle: researchAccounts.handle,
            intel: researchPostIntel,
          })
          .from(researchVideos)
          .innerJoin(researchAccounts, eq(researchAccounts.id, researchVideos.accountId))
          .leftJoin(researchPostIntel, eq(researchPostIntel.videoId, researchVideos.id))
          .where(eq(researchVideos.id, id));
        if (found === undefined) return null;
        const { post, handle, intel } = found;
        const workspace = await ctx.workspace(tx, post.workspaceId);
        if (workspace === null) return null;
        if (workspace.archived) throw archivedWorkspace();
        if (post.url === null) {
          throw conflict("The post has no link to save.", { reason: "no_link" });
        }
        const words = (intel?.summary ?? post.hook ?? post.caption ?? "")
          .replace(/\s+/g, " ")
          .trim();
        const title = `@${handle}: ${words || `${post.platform} post`}`.slice(0, 200);
        const { entry, created } = await ctx.deps.kb.ensureReference(
          tx,
          post.workspaceId,
          {
            kind: "reference",
            url: post.url,
            title,
            author: handle,
            tags: [RESEARCH_REFERENCE_TAG],
            ...(intel === null ? {} : { analysis: analysisOf(intel) }),
          },
          kbActor(actor, workspace.createdBy),
        );
        return { entryId: entry.id, created };
      });
    },
  };
}
