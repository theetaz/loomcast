import {
  deriveSkillScope,
  SKILL_MANIFEST_PATH,
  type SkillCatalogEntry,
  type SkillFile,
  SkillManifestSchema,
  type SkillMeta,
  SkillMetaSchema,
  type SkillSummary,
  type SkillVersionDetail,
  type SkillVersionSummary,
  skillMetaFromManifest,
} from "@loomcast/contracts";
import type { SkillRow, SkillVersionRow } from "@loomcast/db";

/** Total UTF-8 size of a skill's file contents. */
export function skillBytes(files: readonly SkillFile[]): number {
  return files.reduce((total, file) => total + Buffer.byteLength(file.content, "utf8"), 0);
}

/** A version's `skill.json`, or null when it has none (or an unreadable one). */
function skillManifest(files: readonly SkillFile[]) {
  const manifest = files.find((file) => file.path === SKILL_MANIFEST_PATH);
  if (manifest === undefined) {
    return null;
  }
  try {
    const parsed = SkillManifestSchema.safeParse(JSON.parse(manifest.content));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The description in a version's `skill.json`, or null when it has none (or an unreadable one). */
export function skillDescription(files: readonly SkillFile[]): string | null {
  return skillManifest(files)?.description ?? null;
}

/** The meta of a version's `skill.json`: the empty meta without a readable one. */
export function skillMetaOf(files: readonly SkillFile[]): SkillMeta {
  return skillMetaFromManifest(skillManifest(files));
}

/** The stored `skills.meta` with its defaults filled in (`{}` for a skill stored before it). */
export function readSkillMeta(stored: unknown): SkillMeta {
  const parsed = SkillMetaSchema.safeParse(stored ?? {});
  return parsed.success ? parsed.data : SkillMetaSchema.parse({});
}

/** Whether the stored meta already holds every field of `meta`, with the same values. */
export function sameSkillMeta(stored: unknown, meta: SkillMeta): boolean {
  const complete =
    typeof stored === "object" &&
    stored !== null &&
    Object.keys(meta).every((key) => key in stored);
  return complete && JSON.stringify(readSkillMeta(stored)) === JSON.stringify(meta);
}

export function toSkillVersionSummary(
  skill: Pick<SkillRow, "name" | "kind">,
  version: SkillVersionRow,
): SkillVersionSummary {
  return {
    skillId: version.skillId,
    name: skill.name,
    kind: skill.kind,
    version: version.version,
    checksum: version.checksum,
    changelog: version.changelog,
    fileCount: version.files.length,
    bytes: skillBytes(version.files),
    publishedByUser: version.publishedByUser,
    publishedAt: version.createdAt.toISOString(),
  };
}

export function toSkillVersionDetail(
  skill: Pick<SkillRow, "name" | "kind">,
  version: SkillVersionRow,
): SkillVersionDetail {
  return { ...toSkillVersionSummary(skill, version), files: version.files };
}

/** A skill with its current version. */
export function toSkillSummary(skill: SkillRow, current: SkillVersionRow): SkillSummary {
  return {
    id: skill.id,
    name: skill.name,
    kind: skill.kind,
    description: skillDescription(current.files),
    latestVersion: current.version,
    checksum: current.checksum,
    updatedAt: skill.updatedAt.toISOString(),
  };
}

/**
 * A skill as the Skills catalogue lists it: the summary and its stored meta, with the scope
 * derived from its name, origin and the workspace slugs. Usage and samples are added per
 * workspace by the caller.
 */
export function toSkillCatalogEntry(
  skill: SkillRow,
  current: SkillVersionRow,
  workspaceSlugs: readonly string[],
): SkillCatalogEntry {
  const meta = readSkillMeta(skill.meta);
  return {
    ...toSkillSummary(skill, current),
    produces: meta.produces,
    stages: meta.stages,
    tools: meta.tools,
    inputs: meta.inputs,
    origin: meta.origin,
    ...deriveSkillScope(skill.name, meta.origin, workspaceSlugs),
    usage: null,
    sampleStrip: null,
  };
}
