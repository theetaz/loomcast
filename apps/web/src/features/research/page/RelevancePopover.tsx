import { type ResearchPage, researchRelevance } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Label } from "@loomcast/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@loomcast/ui/components/popover";
import { useId, useState } from "react";
import { errorMessage } from "@/lib/api";
import { formatRelevance, NO_VALUE } from "../format";
import { useUpdatePage } from "../queries";

const PARTS = [
  { key: "topics", label: "Topics", weight: "40%" },
  { key: "keywords", label: "Keywords", weight: "20%" },
  { key: "formats", label: "Formats", weight: "20%" },
  { key: "judged", label: "Judged", weight: "20%" },
] as const;

function part(value: number | null): string {
  return value === null ? NO_VALUE : formatRelevance(value);
}

/**
 * "Relevance 92" as a chip whose popover shows its parts (spec 5g) and lets the owner set the
 * judged part with a slider, which pins it; Unpin gives it back to the labelling session.
 */
export function RelevancePopover({ page }: { page: ResearchPage }) {
  const id = useId();
  const update = useUpdatePage();
  const [judged, setJudged] = useState(() =>
    Math.round((page.relevanceParts.judged ?? page.relevance ?? 0.5) * 100),
  );
  const preview = researchRelevance({ ...page.relevanceParts, judged: judged / 100 });
  const save = (value: number | null) => update.mutate({ page, body: { judged: value } });

  return (
    <Popover
      onOpenChange={(open) => {
        if (open) {
          update.reset();
          setJudged(Math.round((page.relevanceParts.judged ?? page.relevance ?? 0.5) * 100));
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          className="h-6 rounded-sm px-2 text-xs tabular-nums"
          aria-label={`Relevance ${formatRelevance(page.relevance)}: show its parts`}
        >
          Relevance {formatRelevance(page.relevance)}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72" align="start">
        <div className="grid gap-3 text-sm">
          <p className="font-medium text-foreground">Relevance to the niche</p>
          <dl className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-1 tabular-nums">
            {PARTS.map(({ key, label, weight }) => (
              <div key={key} className="contents">
                <dt className="text-text-2">{label}</dt>
                <dd className="text-right text-muted-foreground text-xs">{weight}</dd>
                <dd className="text-right">{part(page.relevanceParts[key])}</dd>
              </div>
            ))}
          </dl>
          {page.relevanceParts.reason ? (
            <p className="text-pretty text-muted-foreground text-xs">
              “{page.relevanceParts.reason}”
            </p>
          ) : null}
          <div className="grid gap-1.5 border-divider border-t pt-3">
            <div className="flex items-baseline justify-between">
              <Label htmlFor={`${id}-judged`}>Your judgement</Label>
              <span className="text-muted-foreground text-xs tabular-nums">{judged}</span>
            </div>
            <input
              id={`${id}-judged`}
              type="range"
              min={0}
              max={100}
              step={1}
              value={judged}
              onChange={(event) => setJudged(Number(event.target.value))}
              className="w-full accent-primary"
            />
            <p className="text-muted-foreground text-xs tabular-nums">
              Relevance becomes {formatRelevance(preview)}.{" "}
              {page.relevancePinned ? "Pinned by hand." : "Set by the labelling session."}
            </p>
          </div>
          {update.error ? (
            <p role="alert" className="text-destructive text-xs">
              {errorMessage(update.error, "Couldn't save. Try again.")}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {page.relevancePinned ? (
              <Button
                size="sm"
                variant="outline"
                disabled={update.isPending}
                onClick={() => save(null)}
              >
                Unpin
              </Button>
            ) : null}
            <Button size="sm" disabled={update.isPending} onClick={() => save(judged / 100)}>
              <ButtonLabel labels={["Pin", "Saving…"]}>
                {update.isPending ? "Saving…" : "Pin"}
              </ButtonLabel>
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
