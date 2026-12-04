import { RESEARCH_SCAN_LIMITS, type ResearchPlatform } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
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
import { Label } from "@loomcast/ui/components/label";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Textarea } from "@loomcast/ui/components/textarea";
import { cn } from "@loomcast/ui/lib/cn";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { errorMessage, isApiError } from "@/lib/api";
import { pageName, RESEARCH_PLATFORM_BG, RESEARCH_PLATFORM_LABELS } from "../format";
import { useAddPages } from "../queries";
import { ADD_PAGE_PLATFORMS, addLinesError, readAddLines, refusedLine } from "./add-lines";

/** Wraps a trigger button. Adds pages by link or `@handle`, up to 20 at once. */
export function AddPagesDialog({
  workspaceId,
  children,
}: {
  workspaceId: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setFormKey((key) => key + 1);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <AddPagesForm key={formKey} workspaceId={workspaceId} onAdded={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Why the server refused the pages, in words that say what to do next. */
function refusalCopy(error: unknown, line: number | null): string {
  if (!isApiError(error)) return errorMessage(error, "Couldn't add the pages. Try again.");
  const reason = (error.details as { reason?: unknown } | undefined)?.reason;
  if (error.status === 409 && reason === "duplicate") {
    return line === null
      ? "The workspace already has one of these pages."
      : `Line ${line}: the workspace already has this page.`;
  }
  if (error.status === 409 && reason === "limit") return errorMessage(error);
  if (error.status === 400 && line !== null) return `Line ${line}: ${errorMessage(error)}`;
  return errorMessage(error, "Couldn't add the pages. Try again.");
}

function AddPagesForm({ workspaceId, onAdded }: { workspaceId: string; onAdded: () => void }) {
  const id = useId();
  const add = useAddPages(workspaceId);
  const linesRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [platform, setPlatform] = useState<ResearchPlatform | null>(null);
  const [checked, setChecked] = useState(false);

  const lines = readAddLines(text, platform);
  const problem = checked ? addLinesError(lines) : null;
  const refused = add.error ? refusedLine(add.error, lines) : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (add.isPending) return;
    setChecked(true);
    if (addLinesError(lines)) {
      linesRef.current?.focus();
      return;
    }
    add.mutate(
      { pages: lines.map((entry) => entry.request) },
      {
        onSuccess: ({ pages }) => {
          onAdded();
          const [first] = pages;
          toast.success(
            pages.length === 1 && first
              ? `${pageName(first)} added`
              : `${pages.length} pages added`,
            { description: "A studio Mac lists their posts next." },
          );
        },
        onError: () => linesRef.current?.focus(),
      },
    );
  };

  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const shown = lines.filter((entry) => entry.profile !== null || checked);

  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Add pages</DialogTitle>
        <DialogDescription>
          Nothing is fetched to add a page: it shows at once and a studio Mac lists its posts next.
          Facebook pages are never listed; you paste links to their posts when you scan.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-lines`}>Links or @handles</Label>
        <Textarea
          ref={linesRef}
          id={`${id}-lines`}
          value={text}
          rows={5}
          spellCheck={false}
          autoComplete="off"
          className="max-h-56 font-mono text-xs"
          placeholder={"https://www.tiktok.com/@mildly.elsewhere\n@animagraffs"}
          aria-invalid={problem || add.error ? true : undefined}
          aria-describedby={problem || add.error ? `${errorId} ${hintId}` : hintId}
          onChange={(event) => {
            setText(event.target.value);
            if (add.error) add.reset();
          }}
        />
        <p id={hintId} className="text-small text-muted-foreground">
          One per line, up to {RESEARCH_SCAN_LIMITS.addPagesPerRequest}. A handle needs the platform
          below.
        </p>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-platform`}>Platform for handles</Label>
        <Select
          value={platform ?? undefined}
          onValueChange={(value) => setPlatform(value as ResearchPlatform)}
        >
          <SelectTrigger id={`${id}-platform`} className="w-full">
            <SelectValue placeholder="Pick a platform" />
          </SelectTrigger>
          <SelectContent>
            {ADD_PAGE_PLATFORMS.map((option) => (
              <SelectItem key={option} value={option}>
                {RESEARCH_PLATFORM_LABELS[option]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {shown.length > 0 ? (
        <ScrollArea viewportClassName="max-h-40">
          <ul aria-label="Pages to add" className="grid gap-1 text-sm">
            {shown.map((entry) => {
              const bad = entry.problem ?? (refused?.line === entry.line ? "Refused" : null);
              return (
                <li
                  key={entry.line}
                  data-invalid={bad ? "" : undefined}
                  className="flex min-w-0 items-center gap-2"
                >
                  <span className="w-6 shrink-0 text-right text-muted-foreground text-xs tabular-nums">
                    {entry.line}
                  </span>
                  {entry.profile ? (
                    <>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          RESEARCH_PLATFORM_BG[entry.profile.platform],
                        )}
                      />
                      <span className="truncate text-foreground">{pageName(entry.profile)}</span>
                      <span className="shrink-0 text-muted-foreground text-xs">
                        {RESEARCH_PLATFORM_LABELS[entry.profile.platform]}
                      </span>
                    </>
                  ) : (
                    <span className="truncate font-mono text-muted-foreground text-xs">
                      {entry.input}
                    </span>
                  )}
                  {entry.problem ? (
                    <span className="ml-auto shrink-0 text-destructive text-xs">
                      {entry.problem}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </ScrollArea>
      ) : null}

      {problem || add.error ? (
        <p
          id={errorId}
          role="alert"
          className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
        >
          {problem ?? refusalCopy(add.error, refused?.line ?? null)}
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={add.isPending}>
          <ButtonLabel labels={["Add pages", "Adding…"]}>
            {add.isPending ? "Adding…" : "Add pages"}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
