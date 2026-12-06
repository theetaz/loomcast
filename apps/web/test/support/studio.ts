import type { Device } from "@loomcast/contracts";
import { createMockDb, type MockDb, mockWorkspace } from "@/mocks/db";
import { STUDIO_MOCK_IDS, studioSeed } from "@/mocks/studio";
import { seedStudio } from "@/mocks/studio-handlers";
import { onlineStudio } from "./kb";

export const STUDIO_WORKSPACE_SLUG = "unfolded";
export const ids = STUDIO_MOCK_IDS;

/**
 * A signed-in db with one workspace holding the studio fixtures: four projects covering every run
 * state, artifact kind and project status. `devices` defaults to one online studio agent.
 */
export function studioSetup(options: { devices?: Device[]; empty?: boolean } = {}) {
  const workspace = mockWorkspace({ name: "Unfolded Science", slug: STUDIO_WORKSPACE_SLUG });
  const db: MockDb = createMockDb({
    signedIn: true,
    workspaces: [workspace],
    devices: options.devices ?? [onlineStudio()],
  });
  const studio = seedStudio(
    db,
    options.empty
      ? {
          projects: [],
          sources: [],
          runs: [],
          artifacts: [],
          notes: [],
          comments: [],
          runLogs: {},
        }
      : studioSeed(workspace.id, Date.now()),
  );
  return { db, workspace, studio };
}

export const projectsPath = `/w/${STUDIO_WORKSPACE_SLUG}/studio/projects`;
/** A project's page, opened on `stage` when one is given. */
export const projectPath = (id: string, stage?: string) =>
  `${projectsPath}/${id}${stage ? `?stage=${stage}` : ""}`;
