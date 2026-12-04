import {
  getRunnableTool,
  isRunnableTool,
  isStudioSourceUrl,
  parseToolArgs,
  type RunnableTool,
  type Workspace,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Checkbox } from "@loomcast/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@loomcast/ui/components/dialog";
import { Input } from "@loomcast/ui/components/input";
import { Label } from "@loomcast/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { PlayIcon } from "lucide-react";
import { type FormEvent, useId, useMemo, useState } from "react";
import { errorMessage } from "@/lib/api";
import { type ArgValues, argFields, buildArgs, DEFAULT_OPTION } from "./args-form";
import type { CatalogCommand } from "./catalog";
import { activeProjectsQueryOptions, projectSourcesQueryOptions, startRun } from "./queries-studio";

const NEW_PROJECT = "__new";
const NEW_LINK = "__link";

/**
 * Run on a runnable command's row: a dialog to pick a project (or start one), the source to run
 * on, and the command's options as fields built from its arguments. It queues the run and opens
 * the project, where the run is followed live.
 */
export function RunCommandDialog({
  command,
  workspace,
}: {
  command: CatalogCommand;
  workspace: Pick<Workspace, "id" | "slug">;
}) {
  const [open, setOpen] = useState(false);
  if (!isRunnableTool(command.id)) return null;
  const tool = command.id;
  const label = getRunnableTool(tool).label;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" aria-label={`Run ${command.id.replaceAll(".", " ")}`}>
          <PlayIcon aria-hidden="true" />
          Run
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{getRunnableTool(tool).description}</DialogDescription>
        </DialogHeader>
        {open ? (
          <RunForm
            tool={tool}
            argsSchema={command.argsSchema}
            workspace={workspace}
            label={label}
            onDone={() => setOpen(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RunForm({
  tool,
  argsSchema,
  workspace,
  label,
  onDone,
}: {
  tool: RunnableTool;
  argsSchema: Record<string, unknown> | null;
  workspace: Pick<Workspace, "id" | "slug">;
  label: string;
  onDone: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const needsSource = getRunnableTool(tool).target === "source";
  const fields = useMemo(() => argFields(argsSchema), [argsSchema]);
  const projects = useQuery(activeProjectsQueryOptions(workspace.id));
  const [projectChoice, setProjectChoice] = useState<string | null>(null);
  const projectId = projectChoice ?? projects.data?.[0]?.id ?? NEW_PROJECT;
  const isNew = projectId === NEW_PROJECT;
  const sources = useQuery({
    ...projectSourcesQueryOptions(projectId),
    enabled: !isNew && needsSource,
  });
  const [sourceChoice, setSourceChoice] = useState<string | null>(null);
  const sourceId = isNew ? NEW_LINK : (sourceChoice ?? sources.data?.[0]?.id ?? NEW_LINK);
  const [title, setTitle] = useState("");
  const [link, setLink] = useState("");
  const [values, setValues] = useState<ArgValues>({});
  const [problem, setProblem] = useState<string | null>(null);

  const run = useMutation({
    mutationFn: startRun,
    onSuccess: (studioProjectId) => {
      void queryClient.invalidateQueries({ queryKey: ["studio"] });
      onDone();
      void navigate({ href: `/w/${workspace.slug}/studio/projects/${studioProjectId}` });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setProblem(null);
    if (isNew && title.trim() === "") return setProblem("Give the new project a title.");
    const addingLink = needsSource && sourceId === NEW_LINK;
    if (addingLink && !isStudioSourceUrl(link.trim())) {
      return setProblem(
        "Use a public https link to an Instagram, Facebook, Threads, TikTok, YouTube or X post.",
      );
    }
    const args = buildArgs(fields, values);
    const parsed = parseToolArgs(tool, args);
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? "Check the options.");
    run.mutate({
      workspaceId: workspace.id,
      project: isNew ? { title: title.trim() } : { id: projectId },
      source: !needsSource ? null : addingLink ? { url: link.trim() } : { id: sourceId },
      run: { tool, args },
    });
  };

  const error =
    problem ?? (run.isError ? errorMessage(run.error, "Couldn't start the run.") : null);

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-project`}>Project</Label>
        <Select
          value={projectId}
          onValueChange={(value) => {
            // The native select behind it reports "" while its options load: not a choice.
            if (!value) return;
            setProjectChoice(value);
            setSourceChoice(null);
          }}
          disabled={projects.isPending}
        >
          <SelectTrigger id={`${id}-project`} className="w-full">
            <SelectValue placeholder={projects.isPending ? "Loading projects…" : undefined} />
          </SelectTrigger>
          <SelectContent>
            {(projects.data ?? []).map((project) => (
              <SelectItem key={project.id} value={project.id}>
                {project.title}
              </SelectItem>
            ))}
            <SelectItem value={NEW_PROJECT}>New project…</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {isNew ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-title`}>Title</Label>
          <Input
            id={`${id}-title`}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="How a hole becomes a tunnel"
          />
        </div>
      ) : null}
      {needsSource ? (
        <>
          {!isNew ? (
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-source`}>Source</Label>
              <Select
                value={sourceId}
                onValueChange={(value) => {
                  if (value) setSourceChoice(value);
                }}
                disabled={sources.isPending}
              >
                <SelectTrigger id={`${id}-source`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(sources.data ?? []).map((source) => (
                    <SelectItem key={source.id} value={source.id}>
                      {source.url ?? source.title}
                    </SelectItem>
                  ))}
                  <SelectItem value={NEW_LINK}>Add a link…</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {sourceId === NEW_LINK ? (
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-link`}>Link</Label>
              <Input
                id={`${id}-link`}
                type="url"
                inputMode="url"
                value={link}
                onChange={(event) => setLink(event.target.value)}
                placeholder="https://www.instagram.com/reel/…"
              />
            </div>
          ) : null}
        </>
      ) : null}
      {fields.length > 0 ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 font-medium text-foreground text-sm">Options</legend>
          {fields.map((field) => {
            const fieldId = `${id}-arg-${field.key}`;
            if (field.kind === "boolean") {
              return (
                <div key={field.key} className="flex items-start gap-2.5">
                  <Checkbox
                    id={fieldId}
                    checked={values[field.key] === true}
                    onCheckedChange={(checked) =>
                      setValues({ ...values, [field.key]: checked === true })
                    }
                    className="mt-0.5"
                  />
                  <Label htmlFor={fieldId} className="font-normal text-sm text-text-2">
                    {field.label}
                  </Label>
                </div>
              );
            }
            if (field.kind === "number") {
              return (
                <div key={field.key} className="grid gap-1.5">
                  <Label htmlFor={fieldId} className="font-normal text-sm text-text-2">
                    {field.label}
                  </Label>
                  <Input
                    id={fieldId}
                    type="number"
                    inputMode={field.integer ? "numeric" : "decimal"}
                    step={field.integer ? 1 : "any"}
                    min={field.min ?? undefined}
                    max={field.max ?? undefined}
                    placeholder="Default"
                    value={
                      typeof values[field.key] === "string" ? (values[field.key] as string) : ""
                    }
                    onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
                    className="w-40"
                  />
                </div>
              );
            }
            return (
              <div key={field.key} className="grid gap-1.5">
                <Label htmlFor={fieldId} className="font-normal text-sm text-text-2">
                  {field.label}
                </Label>
                <Select
                  value={
                    typeof values[field.key] === "string"
                      ? (values[field.key] as string)
                      : DEFAULT_OPTION
                  }
                  onValueChange={(value) => {
                    if (value) setValues({ ...values, [field.key]: value });
                  }}
                >
                  <SelectTrigger id={fieldId} className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_OPTION}>Default</SelectItem>
                    {field.options.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}
        </fieldset>
      ) : null}
      {error ? (
        <p role="alert" className="text-small text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="submit" disabled={run.isPending}>
          <ButtonLabel labels={[label, "Starting…"]}>
            {run.isPending ? "Starting…" : label}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
