import type { StudioProject } from "@loomcast/contracts";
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
