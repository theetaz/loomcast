import {
  missingSamplePaths,
  SKILL_DRAFT_SOURCE_MATCH_WORDS,
  SKILL_MANIFEST_PATH,
  SKILL_MAX_BYTES,
  SKILL_MAX_FILES,
  SKILL_NAME_RE,
  type SkillDraftCheck,
  type SkillFile,
  type SkillManifest,
  SkillManifestSchema,
  skillMetaFromManifest,
  utf8ByteLength,
} from "@loomcast/contracts";

/** The skill file every draft must have, with front matter. */
export const SKILL_MD_PATH = "SKILL.md";

/** Most lines a `source_match` warning lists. */
const MAX_MATCH_LINES = 100;

/** What the checks need besides the draft's own files. */
export interface CheckContext {
  name: string;
  /** False when the name is a published skill another workspace owns. */
  nameFree: boolean;
  /** The tools catalogue's ids, or null before a catalogue was published. */
  catalogToolIds: ReadonlySet<string> | null;
  /** The untrusted text of the artifacts the draft learned from. */
  sourceTexts: readonly string[];
}

/** `skill.json` parsed, or why it is not valid. */
export function readManifest(
  files: readonly SkillFile[],
): { manifest: SkillManifest } | { error: string } {
  const file = files.find((entry) => entry.path === SKILL_MANIFEST_PATH);
  if (file === undefined) return { error: "skill.json is missing" };
  let value: unknown;
  try {
    value = JSON.parse(file.content);
  } catch {
    return { error: "skill.json is not valid JSON" };
  }
  const parsed = SkillManifestSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue === undefined || issue.path.length === 0 ? "" : `${issue.path.join(".")}: `;
    return { error: `skill.json: ${where}${issue?.message ?? "not a valid manifest"}` };
  }
  return { manifest: parsed.data };
}

/** Lowercase words without punctuation, as the 12-word match compares them. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => word.replace(/^'+|'+$/g, ""))
    .filter((word) => word.length > 0);
}

/** Every run of `size` words in the texts, joined by spaces. */
function shingles(texts: readonly string[], size: number): Set<string> {
  const result = new Set<string>();
  for (const text of texts) {
    const list = words(text);
    for (let start = 0; start + size <= list.length; start += 1) {
      result.add(list.slice(start, start + size).join(" "));
    }
  }
  return result;
}

/**
 * The lines of the draft's files that hold a run of `SKILL_DRAFT_SOURCE_MATCH_WORDS` words that
 * also appears in the source texts: the guard against a post's own words becoming instructions.
 */
export function sourceMatches(
  files: readonly SkillFile[],
  sourceTexts: readonly string[],
): NonNullable<SkillDraftCheck["lines"]> {
  const size = SKILL_DRAFT_SOURCE_MATCH_WORDS;
  const known = shingles(sourceTexts, size);
  if (known.size === 0) return [];
  const lines: NonNullable<SkillDraftCheck["lines"]> = [];
  for (const file of files) {
    for (const [index, line] of file.content.split("\n").entries()) {
      const list = words(line);
      for (let start = 0; start + size <= list.length; start += 1) {
        if (known.has(list.slice(start, start + size).join(" "))) {
          lines.push({ path: file.path, line: index + 1, text: line.slice(0, 1_000) });
          break;
        }
      }
      if (lines.length >= MAX_MATCH_LINES) return lines;
    }
  }
  return lines;
}

/**
 * The checks of a draft (spec 3g): manifest valid and naming the draft, `SKILL.md` with front
 * matter, the name rule, sizes, every catalogue tool known, every sample path a file, and the
 * 12-word match against the source text (a warning). Errors block publishing.
 */
export function checkDraft(files: readonly SkillFile[], context: CheckContext): SkillDraftCheck[] {
  const checks: SkillDraftCheck[] = [];
  const read = readManifest(files);
  const manifest = "manifest" in read ? read.manifest : null;
  if ("error" in read) {
    checks.push({ id: "manifest", level: "error", message: read.error });
  } else if (read.manifest.name !== context.name) {
    checks.push({
      id: "manifest",
      level: "error",
      message: `skill.json names ${read.manifest.name}; the draft is ${context.name}`,
    });
  } else {
    checks.push({ id: "manifest", level: "ok", message: "skill.json is valid" });
  }

  const skillMd = files.find((file) => file.path === SKILL_MD_PATH);
  if (skillMd === undefined) {
    checks.push({ id: "skill_md", level: "error", message: "SKILL.md is missing" });
  } else if (!/^---\r?\n[\s\S]*?\bname:\s*\S[\s\S]*?\r?\n---/.test(skillMd.content)) {
    checks.push({
      id: "skill_md",
      level: "error",
      message: "SKILL.md needs front matter with name and description",
    });
  } else {
    checks.push({ id: "skill_md", level: "ok", message: "SKILL.md has its front matter" });
  }

  if (!SKILL_NAME_RE.test(context.name)) {
    checks.push({ id: "name", level: "error", message: "Use lowercase words joined by hyphens" });
  } else if (!context.nameFree) {
    checks.push({
      id: "name",
      level: "error",
      message: "Another workspace publishes a skill with this name; start it with your slug",
    });
  } else {
    checks.push({ id: "name", level: "ok", message: "Name is free" });
  }

  const bytes = files.reduce((total, file) => total + utf8ByteLength(file.content), 0);
  const size = `${files.length} file${files.length === 1 ? "" : "s"}, ${Math.ceil(bytes / 1024)} KB of 1 MiB`;
  checks.push(
    files.length > SKILL_MAX_FILES || bytes > SKILL_MAX_BYTES || files.length === 0
      ? { id: "size", level: "error", message: size }
      : { id: "size", level: "ok", message: size },
  );

  const tools = manifest?.tools ?? [];
  // Engines such as `blender` are allowed; tools of the catalogue are `cm.…` ids.
  const catalogued = tools.filter((tool) => tool.startsWith("cm."));
  if (context.catalogToolIds === null) {
    checks.push({
      id: "tools",
      level: catalogued.length === 0 ? "ok" : "warning",
      message:
        catalogued.length === 0
          ? "Uses no catalogue tools"
          : "No tools catalogue is published to check the tools against",
    });
  } else {
    const unknown = catalogued.filter((tool) => !context.catalogToolIds?.has(tool));
    checks.push(
      unknown.length === 0
        ? { id: "tools", level: "ok", message: "Every tool is in the catalogue" }
        : {
            id: "tools",
            level: "error",
            message: `Not in the tools catalogue: ${unknown.join(", ")}`,
          },
    );
  }

  const missing =
    manifest === null ? [] : missingSamplePaths(skillMetaFromManifest(manifest), files);
  checks.push(
    missing.length === 0
      ? { id: "samples", level: "ok", message: "Every sample file exists" }
      : { id: "samples", level: "error", message: `Missing sample files: ${missing.join(", ")}` },
  );

  const lines = sourceMatches(files, context.sourceTexts);
  checks.push(
    lines.length === 0
      ? { id: "source_match", level: "ok", message: "No line repeats the source" }
      : {
          id: "source_match",
          level: "warning",
          message: `${lines.length} line${lines.length === 1 ? "" : "s"} match the source text`,
          lines,
        },
  );
  return checks;
}
