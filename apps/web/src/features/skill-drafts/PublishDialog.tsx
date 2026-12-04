import { SKILL_CHANGELOG_MAX_LENGTH, type SkillDraft } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { Label } from "@loomcast/ui/components/label";
import { Textarea } from "@loomcast/ui/components/textarea";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { GlobeIcon, TriangleAlertIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { skillCatalogQueryOptions } from "@/features/skills/queries";
import { errorMessage } from "@/lib/api";
import { skillDraftChecksQueryOptions, usePublishSkillDraft } from "./queries";

/** The line every publish shows: what publishing a skill means. */
export const PUBLISH_GLOBAL_NOTE =
  "Published skills are global: every workspace's sessions can load this one.";

/** The version publishing makes: the next one of this workspace's skill of that name, else 1. */
export function useNextSkillVersion(workspaceId: string, name: string): number {
  const catalogue = useQuery(skillCatalogQueryOptions(workspaceId));
  const existing = catalogue.data?.find((skill) => skill.name === name);
  return (existing?.latestVersion ?? 0) + 1;
}

/**
 * Publishing, confirmed: the changelog, the global note, and what stops it (unsaved edits or a
 * check that is an error). A person's session publishes; the page then opens the skill.
 */
export function PublishDialog({
  workspace,
  draft,
  version,
  dirty,
  open,
  onOpenChange,
}: {
  workspace: { id: string; slug: string };
  draft: SkillDraft;
  version: number;
  dirty: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open ? (
          <PublishForm workspace={workspace} draft={draft} version={version} dirty={dirty} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PublishForm({
  workspace,
  draft,
  version,
  dirty,
}: {
  workspace: { id: string; slug: string };
  draft: SkillDraft;
  version: number;
  dirty: boolean;
}) {
  const id = useId();
  const navigate = useNavigate();
  const publish = usePublishSkillDraft(draft.id);
  const checks = useQuery(skillDraftChecksQueryOptions(draft.id));
  const [changelog, setChangelog] = useState(version === 1 ? "First version." : "");
  const errors = checks.data?.checks.filter((check) => check.level === "error") ?? [];
  const warnings = checks.data?.checks.filter((check) => check.level === "warning") ?? [];
  const blocked = dirty || !checks.data?.canPublish;
  const label = `Publish v${version}`;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (blocked || publish.isPending) return;
    publish.mutate(changelog, {
      onSuccess: ({ draft: published }) =>
        void navigate({
          to: "/w/$workspace/studio/skills/$name",
          params: { workspace: workspace.slug, name: published.publishedSkill?.name ?? draft.name },
          search: {},
        }),
    });
  };

  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>
          Publish <span className="break-all font-mono">{draft.name}</span> v{version}
        </DialogTitle>
        <DialogDescription>
          {version === 1
            ? "It becomes a new skill in the catalogue."
            : `It becomes version ${version} of this workspace's skill.`}
        </DialogDescription>
      </DialogHeader>
      <p className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-sm text-text-2">
        <GlobeIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {PUBLISH_GLOBAL_NOTE}
      </p>
      <div className="grid gap-1.5">
        <Label htmlFor={id}>
          Changelog <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Textarea
          id={id}
          value={changelog}
          rows={3}
          maxLength={SKILL_CHANGELOG_MAX_LENGTH}
          onChange={(event) => setChangelog(event.target.value)}
        />
      </div>
      {dirty ? (
        <Blocker>Save your edits first: publishing takes the saved files.</Blocker>
      ) : errors.length > 0 ? (
        <Blocker>
          Fix {errors.length === 1 ? "the error" : `the ${errors.length} errors`} in Checks first:{" "}
          {errors.map((check) => check.message).join("; ")}.
        </Blocker>
      ) : warnings.length > 0 ? (
        <p className="text-small text-muted-foreground">
          {warnings.map((check) => check.message).join("; ")}. A warning does not stop publishing;
          read the lines first.
        </p>
      ) : null}
      {publish.isError ? (
        <p role="alert" className="text-small text-destructive">
          {errorMessage(publish.error, "Couldn't publish the skill. Try again.")}
        </p>
      ) : null}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={blocked || publish.isPending}>
          <ButtonLabel labels={[label, "Publishing…"]}>
            {publish.isPending ? "Publishing…" : label}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}

function Blocker({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 text-small text-destructive">
      <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
