import {
  ARCHIVE_SETTINGS_LIMITS,
  type ArchiveSettings,
  type UpdateArchiveSettingsRequest,
  type Workspace,
} from "@loomcast/contracts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@loomcast/ui/components/alert-dialog";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@loomcast/ui/components/command";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@loomcast/ui/components/input-group";
import { Label } from "@loomcast/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@loomcast/ui/components/popover";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Switch } from "@loomcast/ui/components/switch";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorState } from "@/components/ErrorState";
import { formatBytes } from "@/features/content-item/media-format";
import { workspacesQueryOptions } from "@/features/workspaces/queries";
import { errorMessage, isApiError } from "@/lib/api";
import {
  formatCount,
  localTime,
  nextRunSentence,
  runHourHelper,
  runHourOption,
  utcHourLabel,
} from "./format";
import {
  archivePreviewQueryOptions,
  archiveSettingsQueryOptions,
  useSaveArchiveSettings,
} from "./queries";

/** The form's fields as typed: numbers stay text until saved, so a half-typed value can show. */
export interface PolicyDraft {
  enabled: boolean;
  afterDays: string;
  minMb: string;
  runHourUtc: number;
  maxGbPerRun: string;
  publicCopyTtlDays: string;
  /** Null: every workspace. Empty: nothing chosen yet (invalid). */
  workspaceIds: string[] | null;
}

export type PolicyField =
  | "afterDays"
  | "minMb"
  | "maxGbPerRun"
  | "publicCopyTtlDays"
  | "workspaceIds";

export const POLICY_ERRORS: Record<PolicyField, string> = {
  afterDays: "Enter a whole number from 1 to 3,650.",
  minMb: "Enter a size from 0 to 10,000 MB.",
  maxGbPerRun: "Enter a whole number from 1 to 100.",
  publicCopyTtlDays: "Enter a whole number from 1 to 365.",
  workspaceIds: "Choose at least one workspace, or All workspaces.",
};

/** A draft of the saved settings. Sizes show in decimal megabytes, one decimal at most. */
export function draftOf(settings: ArchiveSettings): PolicyDraft {
  return {
    enabled: settings.enabled,
    afterDays: String(settings.afterDays),
    minMb: String(Math.round(settings.minBytes / 100_000) / 10),
    runHourUtc: settings.runHourUtc,
    maxGbPerRun: String(settings.maxGbPerRun),
    publicCopyTtlDays: String(settings.publicCopyTtlDays),
    workspaceIds: settings.workspaceIds === null ? null : [...settings.workspaceIds],
  };
}

function wholeIn(text: string, range: { min: number; max: number }): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= range.min && value <= range.max ? value : null;
}

/** The value of one field, or null when it is invalid. */
export function fieldValue(
  draft: PolicyDraft,
  field: PolicyField,
): number | string[] | null | false {
  const L = ARCHIVE_SETTINGS_LIMITS;
  switch (field) {
    case "afterDays":
      return wholeIn(draft.afterDays, L.afterDays);
    case "maxGbPerRun":
      return wholeIn(draft.maxGbPerRun, L.maxGbPerRun);
    case "publicCopyTtlDays":
      return wholeIn(draft.publicCopyTtlDays, L.publicCopyTtlDays);
    case "minMb": {
      const trimmed = draft.minMb.trim();
      if (!/^\d+(\.\d)?$/.test(trimmed)) return null;
      const value = Number(trimmed);
      return value >= 0 && value <= 10_000 ? value : null;
    }
    case "workspaceIds":
      return draft.workspaceIds === null
        ? false
        : draft.workspaceIds.length > 0
          ? draft.workspaceIds
          : null;
  }
}

/** Every invalid field, in form order, and the request when there is none. */
export function validatePolicy(draft: PolicyDraft): {
  errors: PolicyField[];
  request: UpdateArchiveSettingsRequest | null;
} {
  const order: PolicyField[] = [
    "afterDays",
    "minMb",
    "maxGbPerRun",
    "publicCopyTtlDays",
    "workspaceIds",
  ];
  const errors = order.filter((field) => fieldValue(draft, field) === null);
  if (errors.length > 0) return { errors, request: null };
  return {
    errors,
    request: {
      enabled: draft.enabled,
      afterDays: Number(draft.afterDays.trim()),
      minBytes: Math.round(Number(draft.minMb.trim()) * 1_000_000),
      runHourUtc: draft.runHourUtc,
      maxGbPerRun: Number(draft.maxGbPerRun.trim()),
      publicCopyTtlDays: Number(draft.publicCopyTtlDays.trim()),
      workspaceIds: draft.workspaceIds,
    },
  };
}

function sameDraft(a: PolicyDraft, b: PolicyDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** `All workspaces`, `{name}`, `{name} and {name}` or `{name} and {n} more`. */
export function workspacesLabel(ids: string[] | null, workspaces: readonly Workspace[]): string {
  if (ids === null) return "All workspaces";
  const names = ids
    .map((id) => workspaces.find((workspace) => workspace.id === id)?.name)
    .filter((name): name is string => name !== undefined);
  if (names.length === 0) return "Choose workspaces";
  if (names.length === 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} more`;
}

const FIELD_ORDER: PolicyField[] = [
  "afterDays",
  "minMb",
  "maxGbPerRun",
  "publicCopyTtlDays",
  "workspaceIds",
];

/**
 * The archive policy card: automatic archiving on or off, and the six numbers that decide what
 * moves, when, and how much per run.
 */
export function ArchivePolicyForm({
  driveConnected,
  primary,
  onDirtyChange,
}: {
  /** Drive is connected on this environment (the Connected state). */
  driveConnected: boolean;
  /** Save may be the page's default button (§2.8): Drive needs no action first. */
  primary: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const id = useId();
  const query = useQuery(archiveSettingsQueryOptions());
  const workspaces = useQuery(workspacesQueryOptions());
  const preview = useQuery(archivePreviewQueryOptions());
  const save = useSaveArchiveSettings();
  const [draft, setDraft] = useState<PolicyDraft | null>(null);
  const [touched, setTouched] = useState<Set<PolicyField>>(new Set());
  const [serverErrors, setServerErrors] = useState<Partial<Record<string, string>>>({});
  const [confirming, setConfirming] = useState(false);
  const switchRef = useRef<HTMLButtonElement>(null);
  const fieldRefs = useRef<Partial<Record<PolicyField, HTMLElement | null>>>({});

  const saved = query.data;
  const base = saved ? draftOf(saved) : null;
  const current = draft ?? base;
  const dirty = current !== null && base !== null && !sameDraft(current, base);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  if (query.isPending) return <PolicySkeleton />;
  if (query.isError || !current || !saved) {
    return (
      <SectionCard title="Archive policy">
        <ErrorState
          size="compact"
          title="Couldn't load the archive policy"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </SectionCard>
    );
  }

  const { errors } = validatePolicy(current);
  const shownError = (field: PolicyField) =>
    touched.has(field) && errors.includes(field)
      ? POLICY_ERRORS[field]
      : (serverErrors[field === "minMb" ? "minBytes" : field] ?? null);
  const update = (patch: Partial<PolicyDraft>) => {
    setDraft({ ...current, ...patch });
    setServerErrors({});
  };
  const blur = (field: PolicyField) => setTouched((prev) => new Set(prev).add(field));
  const now = new Date();
  const days = fieldValue(current, "afterDays");

  const doSave = () => {
    const { request } = validatePolicy(current);
    if (!request) return;
    save.mutate(request, {
      onSuccess: () => {
        setDraft(null);
        setTouched(new Set());
        toast.success("Archive policy saved");
        switchRef.current?.focus();
      },
      onError: (error) => {
        if (isApiError(error, 400) && Array.isArray(error.details)) {
          const next: Record<string, string> = {};
          for (const detail of error.details as { path?: string; message?: string }[]) {
            if (detail.path) next[detail.path] = detail.message ?? "Check this value.";
          }
          setServerErrors(next);
          return;
        }
        toast.error("Couldn't save the archive policy", { description: errorMessage(error) });
      },
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || save.isPending) return;
    setTouched(new Set(FIELD_ORDER));
    const first = FIELD_ORDER.find((field) => errors.includes(field));
    if (first) {
      fieldRefs.current[first]?.focus();
      return;
    }
    if (current.enabled && !saved.enabled) {
      setConfirming(true);
      return;
    }
    doSave();
  };

  const switchLocked = !driveConnected && !saved.enabled;
  const hintId = `${id}-enabled-hint`;
  const runAt = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), current.runHourUtc),
  );

  return (
    <SectionCard title="Archive policy" note={saved.enabled ? "On" : "Off"}>
      <form
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-5"
        aria-label="Archive policy"
      >
        <div className="flex items-start gap-3">
          <Switch
            id={`${id}-enabled`}
            ref={switchRef}
            checked={current.enabled}
            disabled={switchLocked}
            aria-describedby={hintId}
            onCheckedChange={(checked) => update({ enabled: checked })}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${id}-enabled`}>Archive automatically every day</Label>
            <p id={hintId} className="text-sm text-text-2">
              {driveConnected
                ? `Videos of posts that went out more than ${typeof days === "number" ? days : current.afterDays} days ago move to Google Drive. A thumbnail and the full record stay here.`
                : switchLocked
                  ? "Connect Google Drive to turn this on."
                  : `Videos of posts that went out more than ${current.afterDays} days ago move to Google Drive. A thumbnail and the full record stay here.`}
            </p>
            {!driveConnected && saved.enabled ? (
              <p className="flex items-center gap-2 text-sm text-text-2">
                <StatusDot tone="amber" />
                Archiving is on, but Google Drive isn't connected. Runs are skipped until it is.
              </p>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-x-(--grid-gap) gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <NumberField
            id={`${id}-after`}
            label="Archive after"
            suffix="days"
            value={current.afterDays}
            helper="Counted from a post's last publish."
            error={shownError("afterDays")}
            onChange={(value) => update({ afterDays: value })}
            onBlur={() => blur("afterDays")}
            fieldRef={(element) => {
              fieldRefs.current.afterDays = element;
            }}
          />
          <NumberField
            id={`${id}-min`}
            label="Smallest file to archive"
            suffix="MB"
            decimal
            value={current.minMb}
            helper="Smaller files stay on the server."
            error={shownError("minMb")}
            onChange={(value) => update({ minMb: value })}
            onBlur={() => blur("minMb")}
            fieldRef={(element) => {
              fieldRefs.current.minMb = element;
            }}
          />
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${id}-hour`}>Run at</Label>
            <Select
              value={String(current.runHourUtc)}
              onValueChange={(value) => update({ runHourUtc: Number(value) })}
            >
              <SelectTrigger id={`${id}-hour`} aria-label="Run at, in UTC" className="w-full tnum">
                <SelectValue>{runHourOption(current.runHourUtc, now)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: 24 }, (_, hour) => (
                  <SelectItem key={hour} value={String(hour)} className="tnum">
                    {runHourOption(hour, now)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="min-h-[1lh] text-sm text-text-2">
              {runHourHelper(current.runHourUtc, now)}
            </p>
          </div>
          <NumberField
            id={`${id}-cap`}
            label="Most to move per run"
            suffix="GB"
            value={current.maxGbPerRun}
            helper="Keeps a run from slowing the server."
            error={shownError("maxGbPerRun")}
            onChange={(value) => update({ maxGbPerRun: value })}
            onBlur={() => blur("maxGbPerRun")}
            fieldRef={(element) => {
              fieldRefs.current.maxGbPerRun = element;
            }}
          />
          <NumberField
            id={`${id}-ttl`}
            label="Delete public copies after"
            suffix="days"
            value={current.publicCopyTtlDays}
            helper="Temporary copies made for Facebook and Instagram."
            error={shownError("publicCopyTtlDays")}
            onChange={(value) => update({ publicCopyTtlDays: value })}
            onBlur={() => blur("publicCopyTtlDays")}
            fieldRef={(element) => {
              fieldRefs.current.publicCopyTtlDays = element;
            }}
          />
          <WorkspacesField
            id={`${id}-workspaces`}
            value={current.workspaceIds}
            workspaces={workspaces.data ?? []}
            error={shownError("workspaceIds")}
            onChange={(ids) => {
              update({ workspaceIds: ids });
              blur("workspaceIds");
            }}
            fieldRef={(element) => {
              fieldRefs.current.workspaceIds = element;
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 border-divider border-t pt-4">
          <p role="status" className="min-w-0 flex-1 text-sm text-text-2">
            {dirty
              ? "Unsaved changes"
              : saved.enabled && saved.nextRunAt
                ? nextRunSentence(saved.nextRunAt, now)
                : ""}
          </p>
          <div className="ml-auto flex gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setDraft(null);
                setTouched(new Set());
                setServerErrors({});
              }}
            >
              Reset
            </Button>
            <Button
              type="submit"
              variant={primary && dirty ? "default" : "outline"}
              disabled={!dirty || save.isPending}
            >
              <ButtonLabel labels={["Save", "Saving…"]}>
                {save.isPending ? "Saving…" : "Save"}
              </ButtonLabel>
            </Button>
          </div>
        </div>
      </form>

      <AlertDialog open={confirming} onOpenChange={(open) => !open && setConfirming(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Turn on automatic archiving?</AlertDialogTitle>
            <AlertDialogDescription>
              Every day at {localTime(runAt)} ({utcHourLabel(current.runHourUtc)}), Loomcast moves
              videos of posts published more than {current.afterDays} days ago to Google Drive and
              deletes them from this server. Each file is checked in Drive before it is deleted
              here.
            </AlertDialogDescription>
            {preview.data ? (
              <p className="text-sm text-text-2">
                With these settings saved, the first run would archive about{" "}
                {formatCount(preview.data.eligible.files)} files (
                {formatBytes(preview.data.eligible.bytes)}).
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              onClick={() => {
                setConfirming(false);
                doSave();
              }}
            >
              Turn on
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SectionCard>
  );
}

function NumberField({
  id,
  label,
  suffix,
  value,
  helper,
  error,
  decimal = false,
  onChange,
  onBlur,
  fieldRef,
}: {
  id: string;
  label: string;
  suffix: string;
  value: string;
  helper: string;
  error: string | null;
  decimal?: boolean;
  onChange: (value: string) => void;
  onBlur: () => void;
  fieldRef: (element: HTMLInputElement | null) => void;
}) {
  const helperId = `${id}-helper`;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <InputGroup>
        <InputGroupInput
          id={id}
          ref={fieldRef}
          inputMode={decimal ? "decimal" : "numeric"}
          autoComplete="off"
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={helperId}
          className="text-right tnum"
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>{suffix}</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
      <p
        id={helperId}
        className={cn("min-h-[1lh] text-sm", error ? "text-destructive" : "text-text-2")}
      >
        {error ?? helper}
      </p>
    </div>
  );
}

function WorkspacesField({
  id,
  value,
  workspaces,
  error,
  onChange,
  fieldRef,
}: {
  id: string;
  value: string[] | null;
  workspaces: readonly Workspace[];
  error: string | null;
  onChange: (ids: string[] | null) => void;
  fieldRef: (element: HTMLButtonElement | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const helperId = `${id}-helper`;
  const toggle = (workspaceId: string) => {
    const chosen = new Set(value ?? []);
    if (chosen.has(workspaceId)) chosen.delete(workspaceId);
    else chosen.add(workspaceId);
    onChange([...chosen]);
  };
  const helper =
    value === null
      ? "Every workspace, including new ones."
      : `${formatCount(value.length)} of ${formatCount(workspaces.length)} workspaces`;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>Workspaces</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            ref={fieldRef}
            type="button"
            variant="outline"
            aria-haspopup="listbox"
            aria-invalid={error ? true : undefined}
            aria-describedby={helperId}
            className="w-full justify-between font-normal"
          >
            <span className="truncate">{workspacesLabel(value, workspaces)}</span>
            <ChevronDownIcon aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
          <Command>
            <CommandInput placeholder="Find a workspace" />
            <CommandList>
              <CommandEmpty>No workspace matches.</CommandEmpty>
              <CommandGroup>
                <CommandItem
                  value="All workspaces"
                  onSelect={() => onChange(value === null ? [] : null)}
                >
                  <CheckMark checked={value === null} />
                  All workspaces
                </CommandItem>
                {workspaces.map((workspace) => (
                  <CommandItem
                    key={workspace.id}
                    value={workspace.name}
                    onSelect={() => toggle(workspace.id)}
                  >
                    <CheckMark checked={value?.includes(workspace.id) ?? false} />
                    <span className="truncate">{workspace.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <p
        id={helperId}
        className={cn("min-h-[1lh] text-sm", error ? "text-destructive" : "text-text-2")}
      >
        {error ?? helper}
      </p>
    </div>
  );
}

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "grid size-4 shrink-0 place-items-center rounded-xs border border-input",
          checked && "border-primary bg-primary text-primary-foreground",
        )}
      >
        {checked ? <CheckIcon className="size-3" /> : null}
      </span>
      {checked ? <span className="sr-only">Selected: </span> : null}
    </>
  );
}

function PolicySkeleton() {
  return (
    <SectionCard title="Archive policy" aria-busy>
      <div className="flex flex-col gap-5" aria-hidden="true">
        <div className="flex items-start gap-3">
          <Skeleton className="h-5 w-9" />
          <div className="flex flex-col gap-2">
            <Skeleton className="h-3 w-48" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-x-(--grid-gap) gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {["a", "b", "c", "d", "e", "f"].map((key) => (
            <div key={key} className="flex flex-col gap-1.5">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-(--control-h) w-full" />
              <Skeleton className="h-3 w-40" />
            </div>
          ))}
        </div>
        <div className="flex justify-end border-divider border-t pt-4">
          <Skeleton className="h-(--control-h) w-16" />
        </div>
      </div>
    </SectionCard>
  );
}
