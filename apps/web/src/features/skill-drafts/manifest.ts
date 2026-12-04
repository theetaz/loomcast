import {
  PROGRESS_STEPS,
  type ProgressStepKey,
  SKILL_KINDS,
  SKILL_MANIFEST_PATH,
  SKILL_ORIGINS,
  SKILL_OUTPUT_TYPES,
  type SkillFile,
  type SkillKind,
  type SkillManifest,
  SkillManifestSchema,
  type SkillOrigin,
  type SkillOutputType,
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

/** `skill.json` as the form edits it. Empty strings stand for "not set". */
export interface ManifestForm {
  name: string;
  kind: SkillKind;
  description: string;
  producesType: SkillOutputType | "";
  producesLabel: string;
  stages: ProgressStepKey[];
  tools: string[];
  inputs: string[];
  origin: SkillOrigin | "";
  samples: { title: string; path: string; url: string }[];
}

/** The manifest's keys in the order the form writes them; other keys keep their place after. */
const MANIFEST_KEYS = [
  "name",
  "kind",
  "description",
  "produces",
  "stages",
  "tools",
  "inputs",
  "origin",
  "samples",
] as const;

/** `skill.json`'s text as a JSON object, or null when it is not one. */
export function parseManifestObject(content: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(content);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

/** The form's values from a manifest object, keeping what reads and leaving the rest empty. */
export function manifestToForm(raw: Record<string, unknown>): ManifestForm {
  const produces =
    typeof raw.produces === "object" && raw.produces !== null
      ? (raw.produces as Record<string, unknown>)
      : {};
  const type = text(produces.type);
  const origin = text(raw.origin);
  return {
    name: text(raw.name),
    kind: (SKILL_KINDS as readonly string[]).includes(text(raw.kind))
      ? (text(raw.kind) as SkillKind)
      : "skill",
    description: text(raw.description),
    producesType: (SKILL_OUTPUT_TYPES as readonly string[]).includes(type)
      ? (type as SkillOutputType)
      : "",
    producesLabel: text(produces.label),
    stages: PROGRESS_STEPS.filter((step) => strings(raw.stages).includes(step)),
    tools: strings(raw.tools),
    inputs: strings(raw.inputs),
    origin: (SKILL_ORIGINS as readonly string[]).includes(origin) ? (origin as SkillOrigin) : "",
    samples: Array.isArray(raw.samples)
      ? raw.samples.map((sample) => {
          const entry = typeof sample === "object" && sample !== null ? sample : {};
          const fields = entry as Record<string, unknown>;
          return { title: text(fields.title), path: text(fields.path), url: text(fields.url) };
        })
      : [],
  };
}

/**
 * `skill.json`'s text for the form's values, two-space indented with a final newline. Optional
 * fields left empty are left out unless the manifest had them; keys the form does not know are
 * kept, after the known ones.
 */
export function formToManifestJson(form: ManifestForm, raw: Record<string, unknown>): string {
  const had = (key: string) => Object.hasOwn(raw, key);
  const list = (key: string, values: readonly unknown[]) =>
    values.length > 0 || had(key) ? { [key]: values } : {};
  const samples = form.samples
    .filter((sample) => sample.title.trim() || sample.path.trim() || sample.url.trim())
    .map((sample) => ({
      title: sample.title.trim(),
      ...(sample.path.trim() ? { path: sample.path.trim() } : {}),
      ...(sample.url.trim() ? { url: sample.url.trim() } : {}),
    }));
  const known: Record<string, unknown> = {
    name: form.name.trim(),
    kind: form.kind,
    description: form.description.trim(),
    ...(form.producesType
      ? { produces: { type: form.producesType, label: form.producesLabel.trim() } }
      : {}),
    ...list(
      "stages",
      PROGRESS_STEPS.filter((step) => form.stages.includes(step)),
    ),
    ...list("tools", form.tools),
    ...list("inputs", form.inputs.map((input) => input.trim()).filter(Boolean)),
    ...(form.origin ? { origin: form.origin } : {}),
    ...list("samples", samples),
  };
  const rest = Object.fromEntries(
    Object.entries(raw).filter(([key]) => !(MANIFEST_KEYS as readonly string[]).includes(key)),
  );
  return `${JSON.stringify({ ...known, ...rest }, null, 2)}\n`;
}
