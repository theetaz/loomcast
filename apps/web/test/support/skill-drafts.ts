import { seedSkillDrafts } from "@/mocks/skill-draft-handlers";
import { skillDraftsSeed } from "@/mocks/skill-drafts";
import { mockScriptArtifacts } from "@/mocks/studio-runs";
import { STUDIO_WORKSPACE_SLUG, studioSetup } from "./studio";

export { SKILL_DRAFT_MOCK_IDS as draftIds } from "@/mocks/skill-drafts";

/**
 * The studio fixtures with the B-2 project's script versions, plus one skill draft per status
 * drafted from that project. `empty` leaves the workspace without drafts.
 */
export function skillDraftsSetup(options: { empty?: boolean } = {}) {
  const setup = studioSetup();
  setup.studio.artifacts.push(...mockScriptArtifacts());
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
