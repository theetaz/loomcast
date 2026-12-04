// The Run dialog's option fields, built from a runnable tool's arguments as JSON Schema
// (`toolArgsJsonSchema`): booleans, bounded numbers and enums only, so no field is free text.

export type ArgField =
  | { key: string; kind: "boolean"; label: string }
  | {
      key: string;
      kind: "number";
      label: string;
      integer: boolean;
      min: number | null;
      max: number | null;
    }
  | { key: string; kind: "enum"; label: string; options: string[] };

/** A field's value as the form holds it: a checkbox, the typed text, or the chosen option. */
export type ArgValues = Record<string, boolean | string>;

/** An enum left at the tool's own default. */
export const DEFAULT_OPTION = "__default";

interface JsonProperty {
  type?: unknown;
  enum?: unknown;
  description?: unknown;
  minimum?: unknown;
  maximum?: unknown;
}

/** `maxFrames` as words: "Max frames". */
function words(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const num = (value: unknown): number | null => (typeof value === "number" ? value : null);

/** The fields of a tool's args schema, in its order; anything the form can't edit is left out. */
export function argFields(schema: Record<string, unknown> | null): ArgField[] {
  const properties = (schema?.properties ?? {}) as Record<string, JsonProperty>;
  return Object.entries(properties).flatMap(([key, property]): ArgField[] => {
    const label =
      typeof property.description === "string" && property.description
        ? property.description
        : words(key);
    if (Array.isArray(property.enum) && property.enum.every((value) => typeof value === "string")) {
      return [{ key, kind: "enum", label, options: property.enum as string[] }];
    }
    if (property.type === "boolean") return [{ key, kind: "boolean", label }];
    if (property.type === "number" || property.type === "integer") {
      return [
        {
          key,
          kind: "number",
          label,
          integer: property.type === "integer",
          min: num(property.minimum),
          max: num(property.maximum),
        },
      ];
    }
    return [];
  });
}

/** The args a form sends: ticked booleans, typed numbers and chosen options; the rest left out. */
export function buildArgs(fields: readonly ArgField[], values: ArgValues): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const field of fields) {
    const value = values[field.key];
    if (field.kind === "boolean") {
      if (value === true) args[field.key] = true;
    } else if (field.kind === "number") {
      if (typeof value === "string" && value.trim() !== "") args[field.key] = Number(value);
    } else if (typeof value === "string" && value !== DEFAULT_OPTION) {
      args[field.key] = value;
    }
  }
  return args;
}
