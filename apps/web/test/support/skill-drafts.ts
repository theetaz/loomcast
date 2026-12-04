import { seedSkillDrafts } from "@/mocks/skill-draft-handlers";
import { skillDraftsSeed } from "@/mocks/skill-drafts";
import { STUDIO_WORKSPACE_SLUG, studioSetup } from "./studio";

export { SKILL_DRAFT_MOCK_IDS as draftIds } from "@/mocks/skill-drafts";

/**
 * The studio fixtures plus one skill draft per status, drafted from the B-2 project. `empty`
 * leaves the workspace without drafts.
 */
export function skillDraftsSetup(options: { empty?: boolean } = {}) {
  const setup = studioSetup();
  const drafts = seedSkillDrafts(
    setup.db,
    options.empty
      ? { drafts: [], checks: {} }
      : skillDraftsSeed(setup.workspace.id, setup.workspace.slug),
  );
  return { ...setup, drafts };
}

export const draftsPath = `/w/${STUDIO_WORKSPACE_SLUG}/studio/skills/drafts`;
export const draftPath = (id: string) => `${draftsPath}/${id}`;
