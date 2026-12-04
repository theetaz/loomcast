import type { PostIntelShot, StoredPostIntel } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { cn } from "@loomcast/ui/lib/cn";
import { ChevronDownIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { formatAt, NO_VALUE, plural } from "../posts/format";
import { beatSegments, madeWithLabel, spanText } from "./words";

/** A list of terms and values, two columns from `sm`. Values are third-party text, shown plain. */
export function FactList({
  rows,
  label,
}: {
  rows: readonly { term: string; value: ReactNode }[];
  label?: string;
}) {
  return (
    <dl
      aria-label={label}
      className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[7rem_minmax(0,1fr)]"
    >
      {rows.map((row) => (
        <div key={row.term} className="contents">
          <dt className="text-muted-foreground">{row.term}</dt>
          <dd className="min-w-0 break-words text-foreground max-sm:mb-1">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The first seconds: what is said, shown and written, and the hook's pattern. */
export function HookCard({ intel }: { intel: StoredPostIntel }) {
  const hook = intel.hook;
  const seconds = hook ? Math.max(1, Math.round(hook.endS)) : null;
  const pattern = hook?.patternKey ?? hook?.type ?? null;
  return (
    <SectionCard
      title={seconds ? `Hook · first ${plural(seconds, "second", "seconds")}` : "Hook"}
      action={
        pattern ? (
          <span className="inline-flex h-5 items-center rounded-sm bg-secondary px-1.5 text-2xs text-text-2">
            {pattern}
          </span>
        ) : null
      }
    >
      {hook ? (
        <FactList
          label="Hook"
          rows={[
            { term: "Says", value: hook.words ? `“${hook.words}”` : NO_VALUE },
            { term: "Shows", value: hook.visual ?? NO_VALUE },
            { term: "On screen", value: hook.onScreenText ?? "No text" },
            { term: "Ends at", value: <span className="tnum">{formatAt(hook.endS)}</span> },
          ]}
        />
      ) : (
        <p className="text-muted-foreground text-sm">No hook was found in this post.</p>
      )}
    </SectionCard>
  );
}

const ROLE_CLASSES: Record<string, string> = {
  hook: "bg-chart-1",
  context: "bg-chart-2",
  info: "bg-chart-3",
  proof: "bg-chart-4",
  turn: "bg-chart-5",
  payoff: "bg-chart-1/70",
  cta: "bg-chart-2/70",
  mood: "bg-chart-3/70",
};

/** The beats as labelled segments of a bar as long as the post. */
export function BeatTimeline({
  beats,
  durationS,
}: {
  beats: StoredPostIntel["beats"];
  durationS: number | null;
}) {
  const segments = beatSegments(beats, durationS);
  if (segments.length === 0) return null;
  return (
    <ol aria-label="Beats" className="relative h-9 w-full overflow-hidden rounded-md bg-muted">
      {segments.map((segment) => (
        <li
          key={`${segment.startS}-${segment.label}`}
          data-role={segment.role ?? undefined}
          aria-label={`${segment.label}, ${spanText(segment.startS, segment.endS)}`}
          title={`${segment.label} · ${spanText(segment.startS, segment.endS)}`}
          className={cn(
            "absolute inset-y-0 flex items-center overflow-hidden border-card border-r-2 px-1.5 text-2xs text-white",
            ROLE_CLASSES[segment.role ?? ""] ?? "bg-chart-3",
          )}
          style={{ left: `${segment.left}%`, width: `${segment.width}%` }}
        >
          <span aria-hidden="true" className="truncate">
            {segment.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Shots listed before "Show all". */
const SHOTS_SHOWN = 8;

/** Every shot: when, its role, how it was made, what it shows and the cut into the next. */
export function ShotTable({ shots }: { shots: readonly PostIntelShot[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? shots : shots.slice(0, SHOTS_SHOWN);
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Table aria-label="Shots">
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">#</TableHead>
              <TableHead>Time</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Made with</TableHead>
              <TableHead>Shows</TableHead>
              <TableHead>Cut</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((shot) => (
              <TableRow key={shot.idx}>
                <TableCell className="tabular-nums">{shot.idx + 1}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">
                  {spanText(shot.startS, shot.endS)}
                </TableCell>
                <TableCell>{shot.role ?? NO_VALUE}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {madeWithLabel(shot.madeWith)}
                  {shot.route ? (
                    <span className="block text-muted-foreground text-small">
                      with {shot.route}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="min-w-56">
                  {shot.shows ?? NO_VALUE}
                  {shot.onScreenText ? (
                    <span className="block text-muted-foreground text-small">
                      Text: “{shot.onScreenText}”
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="whitespace-nowrap">{shot.transition ?? NO_VALUE}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {shots.length > SHOTS_SHOWN ? (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          aria-expanded={all}
          onClick={() => setAll((value) => !value)}
        >
          {all ? "Show fewer shots" : `Show all ${shots.length} shots`}
        </Button>
      ) : null}
    </div>
  );
}

/** The timed transcript, folded by default. */
export function Transcript({ intel }: { intel: StoredPostIntel }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const words = intel.transcript?.trim().split(/\s+/).filter(Boolean).length ?? 0;
  if (intel.lines.length === 0 && !intel.transcript) {
    return <p className="text-muted-foreground text-sm">No speech was transcribed.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <Button
        size="sm"
        variant="ghost"
        className="self-start"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronDownIcon
          aria-hidden="true"
          className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")}
        />
        Transcript ({plural(words, "word", "words")})
      </Button>
      <div id={id} hidden={!open}>
        {intel.lines.length > 0 ? (
          <ol aria-label="Transcript" className="flex flex-col gap-1 text-sm">
            {intel.lines.map((line) => (
              <li key={`${line.startS}-${line.text}`} className="flex gap-3">
                <span className="w-12 shrink-0 text-muted-foreground tnum">
                  {formatAt(line.startS)}
                </span>
                <span className="min-w-0">{line.text}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="whitespace-pre-line text-sm">{intel.transcript}</p>
        )}
      </div>
    </div>
  );
}

/** Beats, shots and transcript in one card: the last card of the left column, which grows. */
export function BeatsCard({
  intel,
  shots,
  className,
}: {
  intel: StoredPostIntel;
  shots: readonly PostIntelShot[];
  className?: string;
}) {
  const cuts = intel.pacing.cutsPerMinute;
  const note = [
    plural(shots.length || intel.pacing.shots, "shot", "shots"),
    cuts !== null ? `${Math.round(cuts * 10) / 10} cuts a minute` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <SectionCard title="Beats and shots" note={note} className={className}>
      <div className="flex flex-col gap-4">
        <BeatTimeline beats={intel.beats} durationS={intel.durationS} />
        {shots.length > 0 ? (
          <ShotTable shots={shots} />
        ) : (
          <p className="text-muted-foreground text-sm">
            A quick extraction measures the post without a shot list. Extract it at full depth for
            the shots.
          </p>
        )}
        <Transcript intel={intel} />
      </div>
    </SectionCard>
  );
}
