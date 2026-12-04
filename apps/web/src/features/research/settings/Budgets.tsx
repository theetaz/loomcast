import { RESEARCH_BUDGET_MAX, type ResearchUsage } from "@loomcast/contracts";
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
import { Input } from "@loomcast/ui/components/input";
import { Label } from "@loomcast/ui/components/label";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { formatBytes } from "@/features/studio-projects/format";
import { errorMessage } from "@/lib/api";
import { researchUsageQueryOptions, useDropFrames, useUpdateResearchSettings } from "../queries";
import { overBudgetLines, usageMeters } from "./usage-words";

/** "Drop oldest sprites": frees sprites of non-breakout posts; covers stay. */
function DropFramesButton({ workspaceId, variant }: { workspaceId: string; variant?: "outline" }) {
  const drop = useDropFrames(workspaceId);
  return (
    <Button
      size="sm"
      variant={variant ?? "outline"}
      disabled={drop.isPending}
      onClick={() =>
        drop.mutate(undefined, {
          onSuccess: (result) =>
            toast.success(`Freed ${formatBytes(result.freedBytes)}`, {
              description: `${result.droppedSprites} sprites of posts that are not breakouts. Covers stay.`,
            }),
          onError: (error) => toast.error(errorMessage(error, "Couldn't drop the frames.")),
        })
      }
    >
      <ButtonLabel labels={["Drop oldest sprites", "Dropping…"]}>
        {drop.isPending ? "Dropping…" : "Drop oldest sprites"}
      </ButtonLabel>
    </Button>
  );
}

/**
 * The over-budget banner every Research tab shows while a daily cap is reached or the frames
 * budget is full: what that means for new work, and the way on. Nothing otherwise.
 */
export function OverBudgetBanner({ workspaceId }: { workspaceId: string }) {
  const usage = useQuery(researchUsageQueryOptions(workspaceId));
  const lines = usage.data ? overBudgetLines(usage.data) : [];
  if (lines.length === 0 || !usage.data) return null;
  const framesFull = usage.data.framesBytes >= usage.data.limits.framesBytes;
  return (
    <div
      role="status"
      data-slot="over-budget"
      className="flex flex-wrap items-start gap-3 rounded-lg bg-warning/10 px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <ul className="flex min-w-0 flex-1 flex-col gap-1 text-foreground">
        {lines.map((line) => (
          <li key={line} className="text-pretty">
            {line}
          </li>
        ))}
      </ul>
      {framesFull ? <DropFramesButton workspaceId={workspaceId} /> : null}
    </div>
  );
}

/**
 * "Budgets": listings and extractions today against their daily caps, stored frames against
 * their budget and pages against the workspace's most, each with a bar; when the daily counts
 * start again; and the way to change the caps or free frames.
 */
export function BudgetsCard({ workspaceId }: { workspaceId: string }) {
  const usage = useQuery(researchUsageQueryOptions(workspaceId));
  return (
    <SectionCard
      title="Budgets"
      note={usage.data ? `daily counts start again at ${resetTime(usage.data)}` : undefined}
      action={usage.data ? <CapsDialog workspaceId={workspaceId} usage={usage.data} /> : null}
    >
      {usage.data === undefined ? (
        <div aria-hidden="true" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-12" />
          ))}
        </div>
      ) : (
        <ul aria-label="Budgets" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {usageMeters(usage.data).map((meter) => (
            <li key={meter.key} data-meter={meter.key} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="text-text-2">{meter.label}</span>
                <span
                  className={cn(
                    "tabular-nums",
                    meter.full ? "text-destructive" : "text-foreground",
                  )}
                >
                  {meter.text}
                </span>
              </div>
              <span
                aria-hidden="true"
                className="block h-1.5 overflow-hidden rounded-full bg-muted"
              >
                <span
                  className={cn(
                    "block h-full rounded-full",
                    meter.full ? "bg-destructive" : "bg-chart-1",
                  )}
                  style={{
                    width: `${Math.min(100, Math.round((meter.used / Math.max(1, meter.limit)) * 100))}%`,
                  }}
                />
              </span>
              {meter.key === "frames" && meter.used > 0 ? (
                <span className="text-muted-foreground text-xs">
                  Covers and keyframe sprites; videos are never kept.
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function resetTime(usage: ResearchUsage): string {
  return clock.format(new Date(usage.resetsAt));
}

/** Changes the two daily caps, within the most Research settings accept. */
function CapsDialog({ workspaceId, usage }: { workspaceId: string; usage: ResearchUsage }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const save = useUpdateResearchSettings(workspaceId);
  const [listings, setListings] = useState(String(usage.limits.listingsPerDay));
  const [extractions, setExtractions] = useState(String(usage.limits.extractionsPerDay));
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const listingsPerDay = Number(listings);
    const extractionsPerDay = Number(extractions);
    if (
      !Number.isInteger(listingsPerDay) ||
      listingsPerDay < 1 ||
      listingsPerDay > RESEARCH_BUDGET_MAX.listingsPerDay
    ) {
      setProblem(`Listings a day go from 1 to ${RESEARCH_BUDGET_MAX.listingsPerDay}.`);
      return;
    }
    if (
      !Number.isInteger(extractionsPerDay) ||
      extractionsPerDay < 1 ||
      extractionsPerDay > RESEARCH_BUDGET_MAX.extractionsPerDay
    ) {
      setProblem(`Extractions a day go from 1 to ${RESEARCH_BUDGET_MAX.extractionsPerDay}.`);
      return;
    }
    save.mutate(
      { listingsPerDay, extractionsPerDay },
      {
        onSuccess: () => {
          setOpen(false);
          toast.success("Daily budgets saved");
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setListings(String(usage.limits.listingsPerDay));
          setExtractions(String(usage.limits.extractionsPerDay));
          setProblem(null);
          save.reset();
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Change budgets
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <form noValidate onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Daily budgets</DialogTitle>
            <DialogDescription>
              Work over a cap waits until the next day; nothing is dropped.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-listings`}>Listings a day</Label>
            <Input
              id={`${id}-listings`}
              type="number"
              inputMode="numeric"
              min={1}
              max={RESEARCH_BUDGET_MAX.listingsPerDay}
              value={listings}
              onChange={(event) => setListings(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-extractions`}>Extractions a day</Label>
            <Input
              id={`${id}-extractions`}
              type="number"
              inputMode="numeric"
              min={1}
              max={RESEARCH_BUDGET_MAX.extractionsPerDay}
              value={extractions}
              onChange={(event) => setExtractions(event.target.value)}
            />
          </div>
          {problem || save.error ? (
            <p
              role="alert"
              className="rounded-md bg-destructive/8 px-2.5 py-2 text-small text-destructive"
            >
              {problem ?? errorMessage(save.error, "Couldn't save the budgets.")}
            </p>
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={save.isPending}>
              <ButtonLabel labels={["Save", "Saving…"]}>
                {save.isPending ? "Saving…" : "Save"}
              </ButtonLabel>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
