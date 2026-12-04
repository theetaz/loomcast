import {
  SKILL_MANIFEST_PATH,
  type SkillFile,
  type SkillManifest,
  SkillManifestSchema,
} from "@loomcast/contracts";

export type ManifestRead =
  | { state: "missing" }
  | { state: "invalid"; message: string }
  | { state: "valid"; manifest: SkillManifest };

/** `skill.json` of the working files: missing, not valid (with the first problem), or valid. */
export function readManifest(files: readonly SkillFile[]): ManifestRead {
  const file = files.find((entry) => entry.path === SKILL_MANIFEST_PATH);
  if (!file) return { state: "missing" };
  let raw: unknown;
  try {
    raw = JSON.parse(file.content);
  } catch {
    return { state: "invalid", message: "skill.json is not valid JSON." };
  }
  const parsed = SkillManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.join(".");
    return {
      state: "invalid",
      message: `${where ? `${where}: ` : ""}${issue?.message ?? "Not a valid manifest."}`,
    };
  }
  return { state: "valid", manifest: parsed.data };
}
