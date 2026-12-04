import type { ActorRef } from "@loomcast/contracts";
import { apiTokens, users } from "@loomcast/db";
import { inArray } from "drizzle-orm";
import type { Context } from "hono";
import type { Executor } from "../../lib/db";
import type { AppEnv } from "../../types";
import { currentUser } from "../auth/guards";

/**
 * Who writes to a studio project:
 * - `user`: a signed-in user in the web app.
 * - `token`: an MCP token acting for its user. A studio agent's job token is a token too and
 *   carries the job it was minted for (`jobId`), which limits it to its own run's artifacts.
 * - `system`: the server itself, such as a job hook.
 */
export type StudioActor =
  | { kind: "user"; userId: string }
  | { kind: "token"; tokenId: string; userId: string; jobId?: string | null }
  | { kind: "system" };

export const STUDIO_SYSTEM_ACTOR: StudioActor = Object.freeze({ kind: "system" });

/** The signed-in user of a cookie route. */
export function userStudioActor(c: Context<AppEnv>): StudioActor {
  return { kind: "user", userId: currentUser(c).id };
}

/** The user an actor acts for, or null for the server. */
export function actorUserId(actor: StudioActor): string | null {
  return actor.kind === "system" ? null : actor.userId;
}

/** The token an actor acts through, or null. */
export function actorTokenId(actor: StudioActor): string | null {
  return actor.kind === "token" ? actor.tokenId : null;
}

/** Who wrote a row: its user and token columns. */
export interface ActorColumns {
  userId: string | null;
  tokenId: string | null;
}

/** Names of the users and tokens rows point at, to build `ActorRef`s without a query per row. */
export interface ActorNames {
  users: ReadonlyMap<string, string>;
  tokens: ReadonlyMap<string, { name: string; kind: string }>;
}

export const NO_ACTOR_NAMES: ActorNames = { users: new Map(), tokens: new Map() };

export async function loadActorNames(
  executor: Executor,
  rows: readonly ActorColumns[],
): Promise<ActorNames> {
  const userIds = [...new Set(rows.flatMap((row) => (row.userId ? [row.userId] : [])))];
  const tokenIds = [...new Set(rows.flatMap((row) => (row.tokenId ? [row.tokenId] : [])))];
  const [userRows, tokenRows] = await Promise.all([
    userIds.length === 0
      ? []
      : executor
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds)),
    tokenIds.length === 0
      ? []
      : executor
          .select({ id: apiTokens.id, name: apiTokens.name, kind: apiTokens.kind })
          .from(apiTokens)
          .where(inArray(apiTokens.id, tokenIds)),
  ]);
  return {
    users: new Map(userRows.map((row) => [row.id, row.name])),
    tokens: new Map(tokenRows.map((row) => [row.id, { name: row.name, kind: row.kind }])),
  };
}

/**
 * A row's author as the web app shows it: an agent under its token's name (a studio agent's job
 * token reads "Studio agent"), else the person, else the server. Never a token value.
 */
export function toActorRef(columns: ActorColumns, names: ActorNames): ActorRef {
  if (columns.tokenId !== null) {
    const token = names.tokens.get(columns.tokenId);
    const label =
      token === undefined ? "Agent" : token.kind === "job" ? "Studio agent" : token.name;
    return { kind: "agent", userId: columns.userId, label };
  }
  if (columns.userId !== null) {
    return {
      kind: "user",
      userId: columns.userId,
      label: names.users.get(columns.userId) ?? "Someone",
    };
  }
  return { kind: "system", userId: null, label: "Loomcast" };
}

/** The columns an actor writes as a row's author. */
export function actorColumns(actor: StudioActor): ActorColumns {
  return { userId: actorUserId(actor), tokenId: actorTokenId(actor) };
}
