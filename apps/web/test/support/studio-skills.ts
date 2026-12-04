import { SkillCatalogEntrySchema } from "@loomcast/contracts";

// Skills for the Run stage pickers: some write text (and can run in a project), one does not.

/** A catalogue entry that writes `type`. */
export function writer(index: number, name: string, type: string, stages: string[] = []) {
  return SkillCatalogEntrySchema.parse({
    id: `2b3c4d5e-6f70-4a8b-9c0d-${String(index).padStart(12, "0")}`,
    name,
    kind: "skill",
    description: `${name} skill`,
    latestVersion: 1,
    checksum: "a".repeat(64),
    updatedAt: "2026-11-01T00:00:00.000Z",
    produces: { type, label: type },
    stages,
  });
}

export const WRITERS = [
  writer(1, "build-ladder", "script", ["script"]),
  writer(2, "reels-scripting", "script"),
  writer(3, "ideate-content", "ideas", ["idea"]),
  writer(4, "voiceover", "voiceover", ["voice"]),
];
