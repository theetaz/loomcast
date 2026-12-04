import {
  isRunnableTool,
  PROGRESS_STEP_LABELS,
  type RunnableTool,
  type StudioSource,
  toolArgsJsonSchema,
  toolRegistry,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Checkbox } from "@loomcast/ui/components/checkbox";
import {
  Dialog,
  DialogClose,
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
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api";
import { toolCommand } from "./format";
import { projectQueryOptions, projectsPageQueryOptions, useStartRun } from "./queries";

/** One argument of a runnable tool, as its form shows it. */
export interface ToolArgField {
  name: string;
  type: "boolean" | "number" | "integer" | "enum";
  description: string;
  options?: string[];
  minimum?: number;
  maximum?: number;
}

interface JsonSchemaProperty {
  type?: string;
  enum?: unknown[];
  description?: string;
  minimum?: number;
  maximum?: number;
}

/** The fields of a tool's arguments, read from its JSON Schema, in the schema's order. */
export function toolArgFields(tool: RunnableTool): ToolArgField[] {
  const schema = toolArgsJsonSchema(tool) as { properties?: Record<string, JsonSchemaProperty> };
  return Object.entries(schema.properties ?? {}).flatMap(([name, property]): ToolArgField[] => {
    const description = property.description ?? name;
    if (Array.isArray(property.enum)) {
      return [{ name, type: "enum", description, options: property.enum.map(String) }];
    }
    if (property.type === "boolean") return [{ name, type: "boolean", description }];
    if (property.type === "number" || property.type === "integer") {
      return [
        {
          name,
          type: property.type,
          description,
          ...(property.minimum !== undefined ? { minimum: property.minimum } : {}),
          ...(property.maximum !== undefined ? { maximum: property.maximum } : {}),
        },
      ];
    }
    return [];
  });
}

/** The sources a tool can run on: links for Download, links and uploads for the rest. */
export function sourcesForTool(tool: RunnableTool, sources: readonly StudioSource[]) {
  return sources.filter((source) =>
    tool === "cm.download"
      ? source.kind === "link"
      : source.kind === "link" || source.kind === "upload",
  );
}

/**
 * Starts a tool run with its options. The form is built from the tool's argument schema, so it
 * offers only what the registry allows. Without `projectId` it asks for the project first (the
 * tools catalogue opens it so); without `sourceId` it asks for the source.
 */
export function RunToolDialog({
  workspaceId,
  tool,
  projectId,
  sourceId,
  open: openProp,
  onOpenChange,
  children,
}: {
  workspaceId: string;
  tool: string;
  projectId?: string;
  sourceId?: string;
  /** Controlled from outside, such as from a menu item; leave out to open from `children`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The trigger button. */
  children?: ReactNode;
}) {
  const [openState, setOpenState] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const open = openProp ?? openState;
  const setOpen = (next: boolean) => {
    if (next) setFormKey((key) => key + 1);
    setOpenState(next);
    onOpenChange?.(next);
  };
  if (!isRunnableTool(tool)) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      <DialogContent className="sm:max-w-120">
        <RunToolForm
          key={formKey}
          workspaceId={workspaceId}
          tool={tool}
          fixedProjectId={projectId}
          fixedSourceId={sourceId}
          onStarted={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function RunToolForm({
  workspaceId,
  tool,
  fixedProjectId,
  fixedSourceId,
  onStarted,
}: {
  workspaceId: string;
  tool: RunnableTool;
  fixedProjectId: string | undefined;
  fixedSourceId: string | undefined;
  onStarted: () => void;
}) {
  const id = useId();
  const definition = toolRegistry[tool];
  const fields = toolArgFields(tool);
  const [projectId, setProjectId] = useState(fixedProjectId ?? "");
  const [sourceId, setSourceId] = useState(fixedSourceId ?? "");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [problem, setProblem] = useState<string | null>(null);
  // On by default: every analysis asked for in the app is checked by eye (decision 13).
  const [checkByEye, setCheckByEye] = useState(true);
  // One request per opened form, so a double submit makes one run.
  const [requestId] = useState(() => crypto.randomUUID());

  const projects = useQuery({
    ...projectsPageQueryOptions(workspaceId, { status: "active", page: 1, pageSize: 100 }),
    enabled: fixedProjectId === undefined,
  });
  const detail = useQuery({ ...projectQueryOptions(projectId), enabled: projectId !== "" });
  const sources = sourcesForTool(tool, detail.data?.sources ?? []);
  const start = useStartRun(projectId);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (start.isPending) return;
    if (!projectId) {
      setProblem("Choose a project.");
      return;
    }
    if (definition.target === "source" && !sourceId) {
      setProblem("Choose a source.");
      return;
    }
    const args = Object.fromEntries(
      Object.entries(values).filter(([, value]) => value !== undefined && value !== ""),
    );
    start.mutate(
      {
        tool,
        ...(Object.keys(args).length > 0 ? { args } : {}),
        ...(sourceId ? { sourceId } : {}),
        clientRequestId: requestId,
        ...(tool === "cm.analyze" && checkByEye ? { followUps: ["review" as const] } : {}),
      },
      {
        onSuccess: ({ reused }) => {
          onStarted();
          if (reused) {
            toast.info(`${definition.label} is already queued or running`, {
              description: "The run that is there is kept.",
            });
            return;
          }
          toast.success(`${definition.label} queued`, {
            description:
              tool === "cm.analyze" && checkByEye
                ? "It starts when a studio Mac is free, and the shots are checked by eye after."
                : "It starts when a studio Mac is free.",
          });
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{`${definition.label} with options`}</DialogTitle>
        <DialogDescription>
          <span className="font-mono">{toolCommand(tool)}</span>: {definition.description} Filed
          under {PROGRESS_STEP_LABELS[definition.stage]}.
        </DialogDescription>
      </DialogHeader>

      {fixedProjectId === undefined ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-project`}>Project</Label>
          <Select
            value={projectId}
            onValueChange={(value) => {
              setProjectId(value);
              setSourceId("");
              setProblem(null);
            }}
          >
            <SelectTrigger id={`${id}-project`} className="w-full">
              <SelectValue placeholder="Choose a project" />
            </SelectTrigger>
            <SelectContent>
              {(projects.data?.items ?? []).map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {definition.target === "source" && fixedSourceId === undefined ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-source`}>Source</Label>
          <Select
            value={sourceId}
            disabled={!projectId}
            onValueChange={(value) => {
              setSourceId(value);
              setProblem(null);
            }}
          >
            <SelectTrigger id={`${id}-source`} className="w-full">
              <SelectValue placeholder="Choose a source" />
            </SelectTrigger>
            <SelectContent>
              {sources.map((source) => (
                <SelectItem key={source.id} value={source.id}>
                  {source.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {fields.map((field) => {
        const fieldId = `${id}-${field.name}`;
        if (field.type === "boolean") {
          return (
            <div key={field.name} className="flex items-start gap-2">
              <Checkbox
                id={fieldId}
                checked={values[field.name] === true}
                onCheckedChange={(checked) =>
                  setValues((current) => ({
                    ...current,
                    [field.name]: checked === true || undefined,
                  }))
                }
              />
              <Label htmlFor={fieldId} className="font-normal">
                {field.description}
              </Label>
            </div>
          );
        }
        if (field.type === "enum") {
          return (
            <div key={field.name} className="grid gap-1.5">
              <Label htmlFor={fieldId}>{field.description}</Label>
              <Select
                value={typeof values[field.name] === "string" ? (values[field.name] as string) : ""}
                onValueChange={(value) =>
                  setValues((current) => ({ ...current, [field.name]: value }))
                }
              >
                <SelectTrigger id={fieldId} className="w-full">
                  <SelectValue placeholder="Default" />
                </SelectTrigger>
                <SelectContent>
                  {(field.options ?? []).map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          );
        }
        return (
          <div key={field.name} className="grid gap-1.5">
            <Label htmlFor={fieldId}>{field.description}</Label>
            <Input
              id={fieldId}
              type="number"
              inputMode={field.type === "integer" ? "numeric" : "decimal"}
              min={field.minimum}
              max={field.maximum}
              step={field.type === "integer" ? 1 : "any"}
              placeholder="Default"
              value={values[field.name] === undefined ? "" : String(values[field.name])}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  [field.name]: event.target.value === "" ? undefined : Number(event.target.value),
                }))
              }
            />
          </div>
        );
      })}

      {tool === "cm.analyze" ? (
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${id}-review`}
            checked={checkByEye}
            onCheckedChange={(checked) => setCheckByEye(checked === true)}
            aria-describedby={`${id}-review-note`}
          />
          <div className="grid gap-0.5">
            <Label htmlFor={`${id}-review`} className="font-normal">
              Check the shots by eye afterwards
            </Label>
            <p id={`${id}-review-note`} className="text-small text-muted-foreground">
              The same Mac looks at each shot, so filmed shots are not read as AI.
            </p>
          </div>
        </div>
      ) : null}

      {problem || start.isError ? (
        <p role="alert" className="text-small text-destructive">
          {problem ?? errorMessage(start.error, "Couldn't start the run. Try again.")}
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={start.isPending}>
          <ButtonLabel labels={[definition.label, "Starting…"]}>
            {start.isPending ? "Starting…" : definition.label}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
