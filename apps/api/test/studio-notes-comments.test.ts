import { randomUUID } from "node:crypto";
import type { StudioComment, StudioNote, StudioSource } from "@loomcast/contracts";
import { apiTokens } from "@loomcast/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StudioActor } from "../src/modules/studio";
import {
  call,
  createPipelineHarness,
  createProject,
  insertWorkspace,
  json,
  LINK,
  type PipelineHarness,
  studioOf,
  studioUser,
} from "./studio-support";

let h: PipelineHarness;
let workspaceId: string;

beforeAll(async () => {
  h = await createPipelineHarness();
  workspaceId = await insertWorkspace(h);
});

afterAll(async () => {
  await h?.close();
});

async function agent(name: string): Promise<StudioActor> {
  const [token] = await h.db
    .insert(apiTokens)
    .values({
      userId: h.userId,
      kind: "mcp",
      name,
      tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "a"),
      prefix: randomUUID().slice(0, 8),
      scopes: ["mcp:read", "mcp:write"],
    })
    .returning();
  if (token === undefined) throw new Error("token was not inserted");
  return { kind: "token", tokenId: token.id, userId: h.userId };
}

describe("studio notes", () => {
  it("adds, edits and deletes a note under its author", async () => {
    const project = await createProject(h, workspaceId);
    const created = await json<StudioNote>(
      await call(h, "POST", `/api/studio/projects/${project.id}/notes`, {
        title: "Hook options",
        bodyMd: "- Do you know…?",
      }),
    );
    expect(created).toMatchObject({
      title: "Hook options",
      pinned: false,
      author: { kind: "user", userId: h.userId },
    });
    const edited = await json<StudioNote>(
      await call(h, "PATCH", `/api/studio/notes/${created.id}`, { bodyMd: "Better", pinned: true }),
    );
    expect(edited).toMatchObject({ bodyMd: "Better", pinned: true, title: "Hook options" });
    expect(edited.updatedAt > created.updatedAt).toBe(true);
    expect((await call(h, "DELETE", `/api/studio/notes/${created.id}`)).status).toBe(204);
    expect(
      (await call(h, "PATCH", `/api/studio/notes/${created.id}`, { bodyMd: "x" })).status,
    ).toBe(404);
  });

  it("shows an agent's note under its token's name and keeps it its own", async () => {
    const project = await createProject(h, workspaceId);
    const claude = await agent("Claude Code");
    const studio = studioOf(h);
    const note = await studio.notes.create(
      project.id,
      { bodyMd: "Shots 3 and 7 are filmed." },
      claude,
    );
    expect(note.author).toEqual({ kind: "agent", userId: h.userId, label: "Claude Code" });
    const other = await agent("Codex");
    await expect(
      studio.notes.update(note.id, { bodyMd: "Mine now" }, other, { ownOnly: true }),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (await studio.notes.update(note.id, { bodyMd: "Edited" }, claude, { ownOnly: true })).bodyMd,
    ).toBe("Edited");
  });
});

describe("studio comments", () => {
  it("comments on each target type of the project, and resolves and reopens", async () => {
    const project = await createProject(h, workspaceId);
    const source = await json<StudioSource>(
      await call(h, "POST", `/api/studio/projects/${project.id}/sources`, { url: LINK }),
    );
    const note = await json<StudioNote>(
      await call(h, "POST", `/api/studio/projects/${project.id}/notes`, { bodyMd: "A note" }),
    );
    const comment = (target: unknown) =>
      call(h, "POST", `/api/studio/projects/${project.id}/comments`, {
        target,
        body: "Looks right.",
      });

    for (const target of [
      { type: "project" },
      { type: "stage", id: "research" },
      { type: "source", id: source.id },
      { type: "note", id: note.id },
    ]) {
      const response = await comment(target);
      expect(response.status, JSON.stringify(target)).toBe(201);
      const created = await json<StudioComment>(response);
      expect(created.target).toEqual({ type: target.type, id: target.id ?? null });
      expect(created.author).toMatchObject({ kind: "user", userId: h.userId });
    }

    const elsewhere = await createProject(h, workspaceId);
    const foreign = await json<StudioSource>(
      await call(h, "POST", `/api/studio/projects/${elsewhere.id}/sources`, { url: LINK }),
    );
    expect((await comment({ type: "source", id: foreign.id })).status).toBe(400);
    expect((await comment({ type: "run", id: randomUUID() })).status).toBe(400);
    expect((await comment({ type: "stage", id: "editing" })).status).toBe(400);

    const open = await json<StudioComment>(await comment({ type: "project" }));
    const resolved = await json<StudioComment>(
      await call(h, "POST", `/api/studio/comments/${open.id}/resolve`),
    );
    expect(resolved.resolvedAt).not.toBeNull();
    const reopened = await json<StudioComment>(
      await call(h, "POST", `/api/studio/comments/${open.id}/reopen`),
    );
    expect(reopened.resolvedAt).toBeNull();
    expect((await call(h, "POST", `/api/studio/comments/${randomUUID()}/resolve`)).status).toBe(
      404,
    );

    const counted = await json<{ project: { counts: { openComments: number; notes: number } } }>(
      await call(h, "GET", `/api/studio/projects/${project.id}`),
    );
    expect(counted.project.counts).toMatchObject({ openComments: 5, notes: 1 });
  });

  it("lets an agent comment under its token's name, and keeps archived projects read-only", async () => {
    const project = await createProject(h, workspaceId);
    const claude = await agent("Claude Code");
    const created = await studioOf(h).comments.create(
      project.id,
      { target: { type: "project" }, body: "Ready for the script." },
      claude,
    );
    expect(created.author.label).toBe("Claude Code");
    await call(h, "POST", `/api/studio/projects/${project.id}/archive`);
    expect(
      (await call(h, "POST", `/api/studio/projects/${project.id}/notes`, { bodyMd: "Late" }))
        .status,
    ).toBe(409);
    await expect(studioOf(h).comments.resolve(created.id, studioUser(h))).rejects.toMatchObject({
      status: 409,
    });
  });
});
