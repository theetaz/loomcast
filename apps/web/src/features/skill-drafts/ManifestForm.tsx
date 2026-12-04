import {
  PROGRESS_STEP_LABELS,
  PROGRESS_STEPS,
  SKILL_KINDS,
  SKILL_LIMITS,
  SKILL_OUTPUT_GROUP_KEYS,
  SKILL_OUTPUT_GROUPS,
  type SkillKind,
  type SkillOrigin,
  type SkillOutputType,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Checkbox } from "@loomcast/ui/components/checkbox";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@loomcast/ui/components/command";
import { Input } from "@loomcast/ui/components/input";
import { Label } from "@loomcast/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@loomcast/ui/components/popover";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Textarea } from "@loomcast/ui/components/textarea";
import { useQuery } from "@tanstack/react-query";
import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { SKILL_GROUP_LABELS, SKILL_OUTPUT_LABELS } from "@/features/skills/catalogue";
import { toolCatalogQueryOptions } from "@/features/tools/queries";
import {
  formToManifestJson,
  type ManifestForm,
  manifestToForm,
  parseManifestObject,
} from "./manifest";

const NONE = "none";

/** The ids a manifest's `tools` can name: catalogue commands, their subcommands and engines. */
function useCatalogueToolIds(): { ids: string[]; loaded: boolean } {
  const query = useQuery(toolCatalogQueryOptions(null));
  const ids = useMemo(() => {
    const catalog = query.data;
    if (!catalog) return [];
    return [
      ...catalog.tools.flatMap((tool) => [tool.id, ...tool.subcommands.map((sub) => sub.id)]),
      ...catalog.dependencies.map((dependency) => dependency.id),
    ];
  }, [query.data]);
  return { ids, loaded: query.isSuccess };
}

/**
 * `skill.json` as a form: what the skill makes, its stages, tools from the catalogue, inputs and
 * samples. Every change writes the file's text, which the Raw view shows as it is; a text that
 * changed elsewhere (Raw, a reload) fills the form again.
 */
export function ManifestFormEditor({
  content,
  samplePaths,
  readOnly,
  onChange,
}: {
  content: string;
  /** The draft's other files, offered as sample paths. */
  samplePaths: readonly string[];
  readOnly: boolean;
  onChange: (content: string) => void;
}) {
  const raw = useMemo(() => parseManifestObject(content), [content]);
  const [form, setForm] = useState<ManifestForm | null>(() => (raw ? manifestToForm(raw) : null));
  const written = useRef(content);
  const rawRef = useRef(raw);
  const ids = {
    name: useId(),
    kind: useId(),
    description: useId(),
    type: useId(),
    label: useId(),
    origin: useId(),
    stages: useId(),
  };

  // Text that changed outside the form fills it again.
  useEffect(() => {
    if (content === written.current) return;
    written.current = content;
    rawRef.current = raw;
    setForm(raw ? manifestToForm(raw) : null);
  }, [content, raw]);

  if (form === null || raw === null) {
    return (
      <p className="p-(--card-pad) text-muted-foreground text-sm">
        skill.json is not a JSON object yet. Fix it in Raw, then come back to the form.
      </p>
    );
  }

  const change = (next: Partial<ManifestForm>) => {
    const updated = { ...form, ...next };
    setForm(updated);
    const text = formToManifestJson(updated, rawRef.current ?? {});
    written.current = text;
    onChange(text);
  };

  return (
    <ScrollArea className="min-h-0 flex-1">
      <fieldset
        disabled={readOnly}
        aria-label="skill.json"
        className="grid content-start gap-4 px-(--card-pad) py-4"
      >
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <div className="grid gap-1.5">
            <Label htmlFor={ids.name}>Name</Label>
            <Input id={ids.name} value={form.name} readOnly className="font-mono" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={ids.kind}>Kind</Label>
            <Select
              value={form.kind}
              onValueChange={(value) => change({ kind: value as SkillKind })}
            >
              <SelectTrigger id={ids.kind} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SKILL_KINDS.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {kind === "skill" ? "Skill" : "Recipe"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={ids.description}>Description</Label>
          <Textarea
            id={ids.description}
            value={form.description}
            rows={3}
            maxLength={1_000}
            onChange={(event) => change({ description: event.target.value })}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor={ids.type}>Produces</Label>
            <Select
              value={form.producesType || NONE}
              onValueChange={(value) =>
                change({ producesType: value === NONE ? "" : (value as SkillOutputType) })
              }
            >
              <SelectTrigger id={ids.type} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not declared</SelectItem>
                {SKILL_OUTPUT_GROUP_KEYS.map((group) => (
                  <SelectGroup key={group}>
                    <SelectLabel>{SKILL_GROUP_LABELS[group]}</SelectLabel>
                    {SKILL_OUTPUT_GROUPS[group].map((type) => (
                      <SelectItem key={type} value={type}>
                        {SKILL_OUTPUT_LABELS[type]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={ids.label}>What people call it</Label>
            <Input
              id={ids.label}
              value={form.producesLabel}
              maxLength={SKILL_LIMITS.label}
              disabled={readOnly || form.producesType === ""}
              placeholder="Build Ladder script"
              onChange={(event) => change({ producesLabel: event.target.value })}
            />
          </div>
        </div>

        <fieldset className="grid gap-2">
          <legend className="mb-1.5 font-medium text-control">Stages</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {PROGRESS_STEPS.map((step) => {
              const id = `${ids.stages}-${step}`;
              return (
                <Label key={step} htmlFor={id} className="flex items-center gap-2 font-normal">
                  <Checkbox
                    id={id}
                    checked={form.stages.includes(step)}
                    onCheckedChange={(on) =>
                      change({
                        stages:
                          on === true
                            ? [...form.stages, step]
                            : form.stages.filter((entry) => entry !== step),
                      })
                    }
                  />
                  {PROGRESS_STEP_LABELS[step]}
                </Label>
              );
            })}
          </div>
        </fieldset>

        <ToolsField
          tools={form.tools}
          readOnly={readOnly}
          onChange={(tools) => change({ tools })}
        />

        <ListField
          legend="Inputs"
          addLabel="Add an input"
          itemLabel={(index) => `Input ${index + 1}`}
          values={form.inputs}
          max={SKILL_LIMITS.inputs}
          placeholder="The machine or structure to build"
          onChange={(inputs) => change({ inputs })}
        />

        <SamplesField
          samples={form.samples}
          samplePaths={samplePaths}
          onChange={(samples) => change({ samples })}
        />

        <div className="grid gap-1.5 sm:max-w-60">
          <Label htmlFor={ids.origin}>Origin</Label>
          <Select
            value={form.origin || NONE}
            onValueChange={(value) =>
              change({ origin: value === NONE ? "" : (value as SkillOrigin) })
            }
          >
            <SelectTrigger id={ids.origin} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Not declared</SelectItem>
              <SelectItem value="ours">Ours</SelectItem>
              <SelectItem value="upstream">Upstream (a vendor's)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </fieldset>
    </ScrollArea>
  );
}

/** The tools a skill uses, as removable chips, and a combobox over the tools catalogue. */
function ToolsField({
  tools,
  readOnly,
  onChange,
}: {
  tools: readonly string[];
  readOnly: boolean;
  onChange: (tools: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const catalogue = useCatalogueToolIds();
  const known = new Set(catalogue.ids);
  const options = catalogue.ids.filter((id) => !tools.includes(id));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 font-medium text-control">Tools</legend>
      <ul aria-label="Tools" className="flex flex-wrap items-center gap-1.5">
        {tools.map((tool) => (
          <li
            key={tool}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-secondary pr-1 pl-2 font-mono text-text-2 text-xs"
          >
            {tool}
            {catalogue.loaded && !known.has(tool) ? (
              <span className="font-sans text-destructive">(not in the catalogue)</span>
            ) : null}
            {readOnly ? null : (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${tool}`}
                onClick={() => onChange(tools.filter((entry) => entry !== tool))}
              >
                <XIcon aria-hidden="true" />
              </Button>
            )}
          </li>
        ))}
        {readOnly || tools.length >= SKILL_LIMITS.tools ? null : (
          <li>
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <Button type="button" variant="outline" size="sm">
                  <PlusIcon aria-hidden="true" />
                  Add a tool
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-72 p-0" align="start">
                <Command label="Find a tool">
                  <CommandInput placeholder="Find a tool" />
                  <CommandList>
                    <CommandEmpty>
                      {catalogue.loaded ? "No tool has that id." : "Loading the catalogue…"}
                    </CommandEmpty>
                    {options.map((id) => (
                      <CommandItem
                        key={id}
                        value={id}
                        className="font-mono"
                        onSelect={() => {
                          onChange([...tools, id]);
                          setOpen(false);
                        }}
                      >
                        {id}
                      </CommandItem>
                    ))}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </li>
        )}
      </ul>
    </fieldset>
  );
}

/** A list of short texts, one input each, with add and remove. */
function ListField({
  legend,
  addLabel,
  itemLabel,
  values,
  max,
  placeholder,
  onChange,
}: {
  legend: string;
  addLabel: string;
  itemLabel: (index: number) => string;
  values: readonly string[];
  max: number;
  placeholder?: string;
  onChange: (values: string[]) => void;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 font-medium text-control">{legend}</legend>
      {values.map((value, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            aria-label={itemLabel(index)}
            value={value}
            maxLength={SKILL_LIMITS.input}
            placeholder={placeholder}
            onChange={(event) =>
              onChange(values.map((entry, at) => (at === index ? event.target.value : entry)))
            }
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove ${itemLabel(index).toLowerCase()}`}
            onClick={() => onChange(values.filter((_, at) => at !== index))}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      ))}
      {values.length < max ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => onChange([...values, ""])}
        >
          <PlusIcon aria-hidden="true" />
          {addLabel}
        </Button>
      ) : null}
    </fieldset>
  );
}

/** Samples: a title and a file of the skill or an https link. */
function SamplesField({
  samples,
  samplePaths,
  onChange,
}: {
  samples: ManifestForm["samples"];
  samplePaths: readonly string[];
  onChange: (samples: ManifestForm["samples"]) => void;
}) {
  const listId = useId();
  const set = (index: number, next: Partial<ManifestForm["samples"][number]>) =>
    onChange(samples.map((sample, at) => (at === index ? { ...sample, ...next } : sample)));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 font-medium text-control">Samples</legend>
      <datalist id={listId}>
        {samplePaths.map((path) => (
          <option key={path} value={path} />
        ))}
      </datalist>
      {samples.map((sample, index) => (
        <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Input
            aria-label={`Sample ${index + 1} title`}
            value={sample.title}
            maxLength={SKILL_LIMITS.sampleTitle}
            placeholder="Hole to tunnel beat sheet"
            onChange={(event) => set(index, { title: event.target.value })}
          />
          <Input
            aria-label={`Sample ${index + 1} file or link`}
            list={listId}
            value={sample.url || sample.path}
            className="font-mono"
            placeholder="samples/beat-sheet.md"
            onChange={(event) => {
              const value = event.target.value;
              set(
                index,
                /^https?:/i.test(value) ? { url: value, path: "" } : { path: value, url: "" },
              );
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove sample ${index + 1}`}
            onClick={() => onChange(samples.filter((_, at) => at !== index))}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      ))}
      {samples.length < SKILL_LIMITS.samples ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => onChange([...samples, { title: "", path: "", url: "" }])}
        >
          <PlusIcon aria-hidden="true" />
          Add a sample
        </Button>
      ) : null}
    </fieldset>
  );
}
