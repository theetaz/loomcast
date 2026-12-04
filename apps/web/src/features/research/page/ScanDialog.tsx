import {
  RESEARCH_SCAN_LIMITS,
  type ResearchPage,
  researchExternalIdFromUrl,
} from "@loomcast/contracts";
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
import { RadioGroup, RadioGroupItem } from "@loomcast/ui/components/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Textarea } from "@loomcast/ui/components/textarea";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { errorMessage, isApiError } from "@/lib/api";
import { pageName, RESEARCH_PLATFORM_LABELS } from "../format";
import { useScanPage } from "../queries";

/** The sizes a scan offers; the default is the contracts' (8). */
export const TOP_N_OPTIONS = [3, 5, 8, 10, 15, 20] as const;

/** The non-empty lines of `text`, with their line numbers. */
export function readLinks(text: string): { line: number; url: string }[] {
  return text
    .split(/\r?\n/)
    .map((url, index) => ({ line: index + 1, url: url.trim() }))
    .filter((entry) => entry.url.length > 0);
}

/** What is wrong with the pasted links, or null when they can be sent. */
export function scanLinksError(page: Pick<ResearchPage, "platform">, text: string): string | null {
  const links = readLinks(text);
  const platform = RESEARCH_PLATFORM_LABELS[page.platform];
  if (links.length === 0) {
    return page.platform === "facebook" ? "Paste at least one link to a Facebook post." : null;
  }
  if (links.length > RESEARCH_SCAN_LIMITS.links) {
    return `Paste at most ${RESEARCH_SCAN_LIMITS.links} links; this has ${links.length}.`;
  }
  const bad = links.find((entry) => researchExternalIdFromUrl(page.platform, entry.url) === null);
  return bad ? `Line ${bad.line} isn't a link to one ${platform} post.` : null;
}

/** Why the server would not start the scan, in words that say what to do next. */
export function scanRefusalCopy(error: unknown): string {
  if (isApiError(error, 409)) {
    const reason = (error.details as { reason?: unknown } | undefined)?.reason;
    if (reason === "scan_in_progress") {
      return "This page is already being scanned. Wait for it to finish, or cancel it first.";
    }
  }
  return errorMessage(error, "Couldn't start the scan. Try again.");
}

/** Wraps a trigger button. "Scan now": list the page, extract its top posts, write a report. */
export function ScanDialog({ page, children }: { page: ResearchPage; children: ReactNode }) {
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
      <DialogContent className="sm:max-w-md">
        <ScanForm key={formKey} page={page} onStarted={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ScanForm({ page, onStarted }: { page: ResearchPage; onStarted: () => void }) {
  const id = useId();
  const scan = useScanPage(page);
  const linksRef = useRef<HTMLTextAreaElement>(null);
  const [topN, setTopN] = useState<number>(RESEARCH_SCAN_LIMITS.topNDefault);
  const [depth, setDepth] = useState<"full" | "quick">("full");
  const [links, setLinks] = useState("");
  const [linksProblem, setLinksProblem] = useState<string | null>(null);
  const facebook = page.platform === "facebook";
  const pasted = readLinks(links);
  const platform = RESEARCH_PLATFORM_LABELS[page.platform];

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (scan.isPending) return;
    const problem = scanLinksError(page, links);
    if (problem) {
      setLinksProblem(problem);
      linksRef.current?.focus();
      return;
    }
    const urls = pasted.map((entry) => entry.url);
    scan.mutate(urls.length > 0 ? { topN: urls.length, depth, links: urls } : { topN, depth }, {
      onSuccess: (started) => {
        onStarted();
        toast.success(`Scanning ${pageName(page)}`, {
          description:
            urls.length > 0
              ? `${urls.length} ${urls.length === 1 ? "post" : "posts"} to extract, then a report.`
              : `Listing first, then the top ${started.requested.topN} posts, then a report.`,
        });
      },
    });
  };

  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Scan {pageName(page)}</DialogTitle>
        <DialogDescription>
          A studio Mac lists the page, extracts its top posts by outlier and the report is written
          to the knowledge base. Videos are deleted from the Mac after each extraction.
        </DialogDescription>
      </DialogHeader>

      {facebook ? null : (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-top`}>Posts to extract</Label>
          <Select
            value={String(topN)}
            onValueChange={(value) => setTopN(Number(value))}
            disabled={pasted.length > 0}
          >
            <SelectTrigger id={`${id}-top`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TOP_N_OPTIONS.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  Top {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 font-medium text-sm">Depth</legend>
        <RadioGroup
          value={depth}
          onValueChange={(value) => setDepth(value as "full" | "quick")}
          className="grid gap-2"
        >
          <div className="flex items-start gap-2">
            <RadioGroupItem id={`${id}-full`} value="full" />
            <Label htmlFor={`${id}-full`} className="grid gap-0.5 font-normal">
              Full
              <span className="text-muted-foreground text-small">
                Shots, transcript, keyframes and the eye review.
              </span>
            </Label>
          </div>
          <div className="flex items-start gap-2">
            <RadioGroupItem id={`${id}-quick`} value="quick" />
            <Label htmlFor={`${id}-quick`} className="grid gap-0.5 font-normal">
              Quick
              <span className="text-muted-foreground text-small">
                Hook, numbers and the cover only.
              </span>
            </Label>
          </div>
        </RadioGroup>
      </fieldset>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-links`}>
          Post links{" "}
          {facebook ? null : <span className="font-normal text-muted-foreground">(optional)</span>}
        </Label>
        <Textarea
          ref={linksRef}
          id={`${id}-links`}
          value={links}
          rows={4}
          spellCheck={false}
          autoComplete="off"
          className="max-h-48 font-mono text-xs"
          aria-invalid={linksProblem ? true : undefined}
          aria-describedby={
            linksProblem ? `${id}-links-error ${id}-links-hint` : `${id}-links-hint`
          }
          onChange={(event) => {
            setLinks(event.target.value);
            if (linksProblem) setLinksProblem(null);
          }}
        />
        {linksProblem ? (
          <p id={`${id}-links-error`} className="text-small text-destructive">
            {linksProblem}
          </p>
        ) : null}
        <p id={`${id}-links-hint`} className="text-small text-muted-foreground">
          {facebook
            ? `One per line, up to ${RESEARCH_SCAN_LIMITS.links}. Facebook doesn't let Loomcast list a page's posts, so paste the ones to extract.`
            : `One per line, up to ${RESEARCH_SCAN_LIMITS.links}. Pasted ${platform} posts are extracted instead of the top ones.`}
        </p>
      </div>

      {scan.error ? (
        <p
          role="alert"
          className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
        >
          {scanRefusalCopy(scan.error)}
        </p>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={scan.isPending}>
          <ButtonLabel labels={["Start scan", "Starting…"]}>
            {scan.isPending ? "Starting…" : "Start scan"}
          </ButtonLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
