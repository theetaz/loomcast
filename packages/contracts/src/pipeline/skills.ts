import { z } from "zod";
import { isPlainText } from "../api/kb";
import { type PostFormat, SkillKindSchema } from "../enums";
import { ToolIdSchema } from "../studio/tools";
import { utf8ByteLength } from "../util/utf8";
import { PROGRESS_STEPS, ProgressStepKeySchema } from "./progress";

// Skills are versioned packs of text files (instructions, recipes, JSON contracts) that producer
// sessions load. They are published through MCP, stored by the server and synced into each studio
// agent's workspace, so every path must stay inside the skill's own directory.

/** A skill or recipe name, such as `scriptwriting` or `vertical-explainer`. */
export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const SkillNameSchema = z.string().regex(SKILL_NAME_RE, {
  message: "Use 1 to 64 lowercase letters, digits and hyphens, starting with a letter or digit",
});

/** Published versions of a skill count up from 1. */
export const SkillVersionNumberSchema = z.number().int().min(1);

export const SKILL_MAX_FILES = 200;
/** Total size of a skill's file contents, in UTF-8 bytes. */
export const SKILL_MAX_BYTES = 1024 * 1024;
export const SKILL_DESCRIPTION_MAX_LENGTH = 1_000;
export const SKILL_CHANGELOG_MAX_LENGTH = 2_000;

/** The manifest every skill directory carries. */
export const SKILL_MANIFEST_PATH = "skill.json";

/** A relative file path: letters, digits, `.`, `_`, `-` and `/`, never `..`. */
export const SKILL_PATH_RE = /^(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/;

/**
 * Whether `path` is a plain relative path inside the skill directory: it matches
 * `SKILL_PATH_RE`, does not start or end with `/`, and has no empty or `.` segments.
 */
export function isSkillPath(path: string): boolean {
  if (!SKILL_PATH_RE.test(path)) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== ".");
}

export const SkillPathSchema = z.string().refine(isSkillPath, {
  message: "Use a relative path inside the skill, such as SKILL.md or templates/hook.md",
});

/** One text file of a skill. */
export const SkillFileSchema = z.object({
  path: SkillPathSchema,
  content: z.string().refine(isPlainText, {
    message: "Skill files must be text without control characters",
  }),
});
export type SkillFile = z.infer<typeof SkillFileSchema>;

/**
 * The files of a skill: 1 to 200, at most 1 MiB in total, and no two paths that differ only in
 * case (they would collide on a case-insensitive disk).
 */
export const SkillFilesSchema = z
  .array(SkillFileSchema)
  .min(1)
  .max(SKILL_MAX_FILES)
  .superRefine((files, ctx) => {
    const seen = new Set<string>();
    files.forEach((file, index) => {
      const key = file.path.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          message: "File paths must not repeat, ignoring case",
          path: [index, "path"],
        });
      }
      seen.add(key);
    });
    const bytes = files.reduce((total, file) => total + utf8ByteLength(file.content), 0);
    if (bytes > SKILL_MAX_BYTES) {
      ctx.addIssue({ code: "custom", message: "A skill must total at most 1 MiB" });
    }
  });

/**
 * What a skill produces, by group. A post type is a `PostFormat`, so "skills that make carousels"
 * and "carousels in the Library" are the same filter value.
 */
export const SKILL_OUTPUT_GROUPS = {
  posts: ["reel", "video", "carousel", "image", "story", "text"],
  parts: ["script", "voiceover", "audio"],
  findings: ["analysis", "research", "ideas"],
  operations: ["publishing", "setup", "automation", "router"],
} as const;
export type SkillOutputGroup = keyof typeof SKILL_OUTPUT_GROUPS;
export const SKILL_OUTPUT_GROUP_KEYS = Object.keys(SKILL_OUTPUT_GROUPS) as SkillOutputGroup[];

export const SKILL_OUTPUT_TYPES = [
  ...SKILL_OUTPUT_GROUPS.posts,
  ...SKILL_OUTPUT_GROUPS.parts,
  ...SKILL_OUTPUT_GROUPS.findings,
  ...SKILL_OUTPUT_GROUPS.operations,
] as const;
export const SkillOutputTypeSchema = z.enum(SKILL_OUTPUT_TYPES);
export type SkillOutputType = (typeof SKILL_OUTPUT_TYPES)[number];

/** The group an output type belongs to. */
export function skillOutputGroup(type: SkillOutputType): SkillOutputGroup {
  const group = SKILL_OUTPUT_GROUP_KEYS.find((key) =>
    (SKILL_OUTPUT_GROUPS[key] as readonly string[]).includes(type),
  );
  if (group === undefined) throw new Error(`no group for ${type}`);
  return group;
}

/** The post format an output type makes, or null when it makes no post. */
export function skillOutputFormat(type: SkillOutputType): PostFormat | null {
  return (SKILL_OUTPUT_GROUPS.posts as readonly string[]).includes(type)
    ? (type as PostFormat)
    : null;
}

/** Router and automation skills start nothing on their own, so they offer no "Use". */
export function isUsableSkillOutput(type: SkillOutputType): boolean {
  return type !== "router" && type !== "automation";
}

/**
 * `ours`: written for our pages. `upstream`: a vendor's skill we carry unchanged, such as
 * `agent-browser`.
 */
export const SKILL_ORIGINS = ["ours", "upstream"] as const;
export const SkillOriginSchema = z.enum(SKILL_ORIGINS);
export type SkillOrigin = (typeof SKILL_ORIGINS)[number];

export const SKILL_LIMITS = {
  label: 80,
  tools: 40,
  inputs: 12,
  input: 200,
  samples: 12,
  sampleTitle: 120,
  sampleUrl: 500,
} as const;

export const SkillProducesSchema = z.object({
  type: SkillOutputTypeSchema,
  /** What people call the output, such as "Explainer reel". */
  label: z.string().trim().min(1).max(SKILL_LIMITS.label),
});
export type SkillProduces = z.infer<typeof SkillProducesSchema>;

/**
 * A sample the skill declares: a text file inside the skill (`path`, shown in the markdown
 * viewer) or a link (`url`), never both. A `path` must be one of the skill's files; the server
 * checks that when the skill is published.
 */
export const SkillDeclaredSampleSchema = z
  .object({
    title: z.string().trim().min(1).max(SKILL_LIMITS.sampleTitle),
    path: SkillPathSchema.optional(),
    url: z
      .url({ protocol: /^https$/ })
      .max(SKILL_LIMITS.sampleUrl)
      .optional(),
  })
  .refine((sample) => (sample.path === undefined) !== (sample.url === undefined), {
    message: "Give a sample either a path or a url",
  });
export type SkillDeclaredSample = z.infer<typeof SkillDeclaredSampleSchema>;

const uniqueStages = z
  .array(ProgressStepKeySchema)
  .max(PROGRESS_STEPS.length)
  .refine((stages) => new Set(stages).size === stages.length, {
    message: "Stages must not repeat",
  });

/**
 * `skill.json`: the name, kind and a one-paragraph description, and optionally what the skill
 * produces, the stages it covers (in step order), the tools it uses, what it needs as input,
 * where it comes from and up to 12 samples. A manifest with only the first three fields stays
 * valid.
 */
export const SkillManifestSchema = z.object({
  name: SkillNameSchema,
  kind: SkillKindSchema,
  description: z.string().trim().min(1).max(SKILL_DESCRIPTION_MAX_LENGTH),
  produces: SkillProducesSchema.optional(),
  stages: uniqueStages.optional(),
  /** Catalogue tool ids (`cm.say`) or engines (`blender`). */
  tools: z.array(ToolIdSchema).max(SKILL_LIMITS.tools).optional(),
  inputs: z
    .array(z.string().trim().min(1).max(SKILL_LIMITS.input))
    .max(SKILL_LIMITS.inputs)
    .optional(),
  origin: SkillOriginSchema.optional(),
  samples: z.array(SkillDeclaredSampleSchema).max(SKILL_LIMITS.samples).optional(),
});
export type SkillManifest = z.infer<typeof SkillManifestSchema>;
export type SkillManifestInput = z.input<typeof SkillManifestSchema>;

/**
 * What the server keeps from a skill's manifest (`skills.meta`), written on every publish. A
 * version without `skill.json`, or with an old three-field one, stores the empty meta.
 */
export const SkillMetaSchema = z.object({
  produces: SkillProducesSchema.nullable().default(null),
  stages: uniqueStages.default([]),
  tools: z.array(ToolIdSchema).max(SKILL_LIMITS.tools).default([]),
  inputs: z
    .array(z.string().trim().min(1).max(SKILL_LIMITS.input))
    .max(SKILL_LIMITS.inputs)
    .default([]),
  origin: SkillOriginSchema.nullable().default(null),
  samples: z.array(SkillDeclaredSampleSchema).max(SKILL_LIMITS.samples).default([]),
});
export type SkillMeta = z.infer<typeof SkillMetaSchema>;

/** The meta of a skill without a manifest or with an old one. */
export const EMPTY_SKILL_META: SkillMeta = {
  produces: null,
  stages: [],
  tools: [],
  inputs: [],
  origin: null,
  samples: [],
};

/** The meta stored for a published manifest, or the empty meta without one. Stages in step order. */
export function skillMetaFromManifest(manifest: SkillManifest | null | undefined): SkillMeta {
  if (manifest == null) return { ...EMPTY_SKILL_META };
  const stages = [...(manifest.stages ?? [])].sort(
    (a, b) => PROGRESS_STEPS.indexOf(a) - PROGRESS_STEPS.indexOf(b),
  );
  return {
    produces: manifest.produces ?? null,
    stages,
    tools: manifest.tools ?? [],
    inputs: manifest.inputs ?? [],
    origin: manifest.origin ?? null,
    samples: manifest.samples ?? [],
  };
}

/** The declared sample paths that are not files of the skill; publishing refuses them. */
export function missingSamplePaths(
  meta: Pick<SkillMeta, "samples">,
  files: readonly Pick<SkillFile, "path">[],
): string[] {
  const paths = new Set(files.map((file) => file.path));
  return meta.samples.flatMap((sample) =>
    sample.path !== undefined && !paths.has(sample.path) ? [sample.path] : [],
  );
}

/**
 * Where a skill belongs, derived rather than declared: `workspace` when its name starts with a
 * workspace's slug and a hyphen (`unfolded-explainer-reel`), `vendor` for an `upstream` skill,
 * else `shared`.
 */
export const SKILL_SCOPES = ["workspace", "shared", "vendor"] as const;
export const SkillScopeSchema = z.enum(SKILL_SCOPES);
export type SkillScope = (typeof SKILL_SCOPES)[number];

export function deriveSkillScope(
  name: string,
  origin: SkillOrigin | null,
  workspaceSlugs: readonly string[],
): { scope: SkillScope; workspaceSlug: string | null } {
  if (origin === "upstream") return { scope: "vendor", workspaceSlug: null };
  // The longest matching slug wins, so `maths-is-beautiful-…` is not filed under `maths`.
  const slug = [...workspaceSlugs]
    .sort((a, b) => b.length - a.length)
    .find((candidate) => name.startsWith(`${candidate}-`));
  return slug === undefined
    ? { scope: "shared", workspaceSlug: null }
    : { scope: "workspace", workspaceSlug: slug };
}

/** A skill checksum: lowercase hex SHA-256. */
export const SkillChecksumSchema = z.string().regex(/^[a-f0-9]{64}$/);

/**
 * The text a skill checksum is the SHA-256 of: every `path`, NUL, `content`, sorted by path and
 * joined with NUL. Paths and contents never contain NUL, so the encoding is unambiguous. The
 * server and the studio agent hash the UTF-8 bytes of this string.
 */
export function skillChecksumInput(files: readonly SkillFile[]): string {
  return [...files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((file) => `${file.path}\u0000${file.content}`)
    .join("\u0000");
}
