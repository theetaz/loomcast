import type { Device } from "@loomcast/contracts";
import { createMockDb, type MockDb, mockWorkspace } from "@/mocks/db";
import { type MockResearch, researchSeed } from "@/mocks/research";
import { mockResearchOf, seedResearch } from "@/mocks/research-handlers";
import { onlineStudio } from "./kb";

export const RESEARCH_WORKSPACE_SLUG = "unfolded";
export const researchBase = `/w/${RESEARCH_WORKSPACE_SLUG}/research`;

/**
 * A signed-in db with one workspace holding the research fixtures: every page, post, task and
 * scan state. `empty` leaves Research without pages and without a niche. `devices` defaults to
 * one online studio Mac.
 */
export function researchSetup(options: { empty?: boolean; devices?: Device[]; now?: number } = {}) {
  const workspace = mockWorkspace({ name: "Unfolded Science", slug: RESEARCH_WORKSPACE_SLUG });
  const db: MockDb = createMockDb({
    signedIn: true,
    workspaces: [workspace],
    devices: options.devices ?? [onlineStudio()],
  });
  const seed: MockResearch = researchSeed(workspace.id, options.now ?? Date.now());
  if (!options.empty) seedResearch(db, workspace.id, seed);
  return { db, workspace, seed, store: mockResearchOf(db) };
}
