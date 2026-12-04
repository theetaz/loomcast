import { createHash, randomUUID } from "node:crypto";
import { type SkillFile, type StudioProject, skillChecksumInput } from "@loomcast/contracts";
import { apiTokens, devices, skills, skillVersions } from "@loomcast/db";
import { type StudioActor, studioServiceFor } from "../src/modules/studio";
import { call, type PipelineHarness } from "./pipeline-support";

export {
  call,
  createPipelineHarness,
  eventsOf,
  insertAsset,
  insertItem,
  insertWorkspace,
  type PipelineHarness,
} from "./pipeline-support";

/** The harness user as a studio actor. */
export function studioUser(h: PipelineHarness): StudioActor {
  return { kind: "user", userId: h.userId };
}

export function studioOf(h: PipelineHarness) {
  return studioServiceFor(h.deps);
}

/** Creates a project through the REST route and returns it. */
export async function createProject(
  h: PipelineHarness,
  workspaceId: string,
  body: Record<string, unknown> = {},
): Promise<StudioProject> {
  const response = await call(h, "POST", `/api/workspaces/${workspaceId}/studio/projects`, {
    title: "How a hole becomes a tunnel",
    ...body,
  });
  if (response.status !== 201) {
    throw new Error(`project was not created: ${response.status} ${await response.text()}`);
  }
  return (await response.json()) as StudioProject;
}

/** The JSON body of a response, typed by the caller. */
export async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

export const LINK = "https://www.instagram.com/reel/DAbcTunnel1/";

/** A paired device of the harness user, with its device token. */
export async function insertDevice(h: PipelineHarness, name = "Mac mini"): Promise<string> {
  const [token] = await h.db
    .insert(apiTokens)
    .values({
      userId: h.userId,
      kind: "device",
      name: `device ${name}`,
      tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "0"),
      prefix: randomUUID().slice(0, 8),
      scopes: ["bridge"],
    })
    .returning();
  if (token === undefined) throw new Error("device token was not inserted");
  const [device] = await h.db
    .insert(devices)
    .values({ name, platform: "darwin-arm64", tokenId: token.id, createdBy: h.userId })
    .returning();
  if (device === undefined) throw new Error("device was not inserted");
  return device.id;
}

/** Publishes a skill at version 1 (or the next version) with `meta`, straight into the tables. */
export async function publishTestSkill(
  h: PipelineHarness,
  name: string,
  meta: Record<string, unknown>,
  files: SkillFile[] = [{ path: "SKILL.md", content: `# ${name}\n` }],
): Promise<{ skillId: string; versionId: string }> {
  const skillId = randomUUID();
  const versionId = randomUUID();
  const checksum = createHash("sha256").update(skillChecksumInput(files), "utf8").digest("hex");
  await h.db.transaction(async (tx) => {
    await tx
      .insert(skills)
      .values({ id: skillId, name, kind: "skill", currentVersionId: versionId, meta });
    await tx.insert(skillVersions).values({ id: versionId, skillId, version: 1, files, checksum });
  });
  return { skillId, versionId };
}
