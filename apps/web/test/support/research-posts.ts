import { type ResearchPage, routes } from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import { createMockDb, type MockDb, mockWorkspace } from "@/mocks/db";
import { researchSeed } from "@/mocks/research";
import { researchPostsFromSeed, seedResearchPosts } from "@/mocks/research-post-handlers";
import { onlineStudio } from "./kb";

export const RESEARCH_WORKSPACE_SLUG = "unfolded";
export const postsPath = `/w/${RESEARCH_WORKSPACE_SLUG}/research/posts`;
export const postPath = (id: string) => `${postsPath}/${id}`;

/**
 * A signed-in db with one workspace holding the research fixtures: the TikTok page's ten posts,
 * one per state of 5e, behind the posts mock API. `now` fixes the fixtures' dates.
 */
export function researchPostsSetup(now = Date.now()) {
  const workspace = mockWorkspace({ name: "Unfolded Science", slug: RESEARCH_WORKSPACE_SLUG });
  const db: MockDb = createMockDb({
    signedIn: true,
    workspaces: [workspace],
    devices: [onlineStudio()],
  });
  const seed = researchSeed(workspace.id, now);
  const state = seedResearchPosts(db, researchPostsFromSeed(seed));
  return { db, workspace, seed, state };
}

/**
 * `research.pages.list` for the Page filter. The research shell's handlers serve it in the app;
 * the posts tests answer it themselves.
 */
export function pagesListHandler(pages: readonly ResearchPage[]) {
  return http.get(`*${routes["research.pages.list"].path}`, () =>
    HttpResponse.json({ items: pages }),
  );
}
