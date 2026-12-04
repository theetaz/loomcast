import { NICHE_LIMITS, type WorkspaceNiche } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Input } from "@loomcast/ui/components/input";
import { Label } from "@loomcast/ui/components/label";
import { Textarea } from "@loomcast/ui/components/textarea";
import { cn } from "@loomcast/ui/lib/cn";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { errorMessage, isApiError } from "@/lib/api";
import { useSaveNiche } from "../queries";
import {
  draftOf,
  NICHE_LIST_LIMITS,
  type NicheDraft,
  type NicheListField,
  requestOf,
  splitWords,
  wordsError,
} from "./words";

const LIST_FIELDS: readonly {
  field: NicheListField;
  label: string;
  placeholder: string;
  hint: string;
}[] = [
  {
    field: "topics",
    label: "Topics",
    placeholder: "engines, aircraft, tunnels",
    hint: "What the posts are about. Relevance weighs these most.",
  },
  {
    field: "keywords",
    label: "Keywords",
    placeholder: "how it works, explained, cutaway",
    hint: "Words that show up in bios and captions of pages like yours.",
  },
  {
    field: "exclusions",
    label: "Leave out",
    placeholder: "unboxing, reviews",
    hint: "Pages about these count as off-niche.",
  },
];

/** The field a server's `400` path names, when it is one of the form's. */
function fieldOfPath(error: unknown): keyof NicheDraft | null {
  if (!isApiError(error, 400) || !Array.isArray(error.details)) return null;
  const path = (error.details[0] as { path?: unknown } | undefined)?.path;
  const field = typeof path === "string" ? path.split(".")[0] : undefined;
  return field && ["statement", "keywords", "topics", "audience", "exclusions"].includes(field)
    ? (field as keyof NicheDraft)
    : null;
}

/**
 * The niche: one statement, up to 20 topics, 20 keywords and 20 words to leave out, and who it is
 * for. Lists are typed with commas between them. It is the anchor of every relevance score, so
 * saving it recomputes the pages. Used in the dialog and inline on an empty Landscape.
 */
export function NicheForm({
  workspaceId,
  niche,
  onSaved,
  footer,
  className,
}: {
  workspaceId: string;
  niche: WorkspaceNiche | undefined;
  onSaved?: (niche: WorkspaceNiche) => void;
  /** Buttons beside Save, such as the dialog's Cancel. */
  footer?: ReactNode;
  className?: string;
}) {
  const id = useId();
  const save = useSaveNiche(workspaceId);
  const [draft, setDraft] = useState<NicheDraft>(() => draftOf(niche));
  const [problems, setProblems] = useState<Partial<Record<keyof NicheDraft, string>>>({});
  const refs = useRef<Partial<Record<keyof NicheDraft, HTMLInputElement | HTMLTextAreaElement>>>(
    {},
  );

  const change = (field: keyof NicheDraft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    if (problems[field]) setProblems(({ [field]: _gone, ...rest }) => rest);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    const found: Partial<Record<keyof NicheDraft, string>> = {};
    if (draft.statement.trim().length > NICHE_LIMITS.statement) {
      found.statement = `Keep it under ${NICHE_LIMITS.statement} characters.`;
    }
    if (draft.audience.trim().length > NICHE_LIMITS.audience) {
      found.audience = `Keep it under ${NICHE_LIMITS.audience} characters.`;
    }
    for (const { field } of LIST_FIELDS) {
      const problem = wordsError(field, splitWords(draft[field]));
      if (problem) found[field] = problem;
    }
    setProblems(found);
    const first = (Object.keys(found) as (keyof NicheDraft)[])[0];
    if (first) {
      refs.current[first]?.focus();
      return;
    }
    save.mutate(requestOf(draft), {
      onSuccess: (saved) => onSaved?.(saved),
      onError: (error) => {
        const field = fieldOfPath(error);
        if (field) refs.current[field]?.focus();
      },
    });
  };

  const serverField = save.error ? fieldOfPath(save.error) : null;
  const problemOf = (field: keyof NicheDraft) =>
    problems[field] ?? (serverField === field ? errorMessage(save.error) : undefined);
  const describedBy = (field: keyof NicheDraft) =>
    problemOf(field) ? `${id}-${field}-error ${id}-${field}-hint` : `${id}-${field}-hint`;

  return (
    <form noValidate onSubmit={submit} className={cn("grid gap-4", className)}>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-statement`}>Niche</Label>
        <Textarea
          ref={(node) => {
            if (node) refs.current.statement = node;
          }}
          id={`${id}-statement`}
          value={draft.statement}
          rows={2}
          placeholder="3D explainers of how machines work"
          aria-invalid={problemOf("statement") ? true : undefined}
          aria-describedby={describedBy("statement")}
          onChange={(event) => change("statement", event.target.value)}
        />
        <FieldNote id={`${id}-statement`} problem={problemOf("statement")}>
          One sentence about what your pages make.
        </FieldNote>
      </div>
      {LIST_FIELDS.map(({ field, label, placeholder, hint }) => {
        const count = splitWords(draft[field]).length;
        return (
          <div key={field} className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor={`${id}-${field}`}>{label}</Label>
              <span
                className={cn(
                  "text-small tabular-nums",
                  count > NICHE_LIST_LIMITS[field].max
                    ? "text-destructive"
                    : "text-muted-foreground",
                )}
              >
                {count} of {NICHE_LIST_LIMITS[field].max}
              </span>
            </div>
            <Input
              ref={(node) => {
                if (node) refs.current[field] = node;
              }}
              id={`${id}-${field}`}
              value={draft[field]}
              placeholder={placeholder}
              autoComplete="off"
              aria-invalid={problemOf(field) ? true : undefined}
              aria-describedby={describedBy(field)}
              onChange={(event) => change(field, event.target.value)}
            />
            <FieldNote id={`${id}-${field}`} problem={problemOf(field)}>
              {hint} Separate them with commas.
            </FieldNote>
          </div>
        );
      })}
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-audience`}>Audience</Label>
        <Input
          ref={(node) => {
            if (node) refs.current.audience = node;
          }}
          id={`${id}-audience`}
          value={draft.audience}
          placeholder="Curious adults who like machines"
          autoComplete="off"
          aria-invalid={problemOf("audience") ? true : undefined}
          aria-describedby={describedBy("audience")}
          onChange={(event) => change("audience", event.target.value)}
        />
        <FieldNote id={`${id}-audience`} problem={problemOf("audience")}>
          Who watches. Optional.
        </FieldNote>
      </div>
      {save.error && !serverField ? (
        <p
          role="alert"
          className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
        >
          {errorMessage(save.error, "Couldn't save the niche. Try again.")}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {footer}
        <Button type="submit" disabled={save.isPending}>
          <ButtonLabel labels={["Save niche", "Saving…"]}>
            {save.isPending ? "Saving…" : "Save niche"}
          </ButtonLabel>
        </Button>
      </div>
    </form>
  );
}

function FieldNote({
  id,
  problem,
  children,
}: {
  id: string;
  problem: string | undefined;
  children: ReactNode;
}) {
  return (
    <>
      {problem ? (
        <p id={`${id}-error`} className="text-small text-destructive">
          {problem}
        </p>
      ) : null}
      <p id={`${id}-hint`} className="text-small text-muted-foreground">
        {children}
      </p>
    </>
  );
}
