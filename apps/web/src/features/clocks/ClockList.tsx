import { Button } from "@loomcast/ui/components/button";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { ArrowDownIcon, ArrowUpIcon, GlobeIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { EmptyState } from "@/components/EmptyState";
import { timeZones } from "@/features/formats/cadence";
import { TimeZoneSelect } from "@/features/formats/TimeZoneSelect";
import { Flag } from "./Flag";
import {
  type Clock,
  canonicalZone,
  clockLabel,
  countryName,
  dayShift,
  dayWord,
  differenceText,
  formatClockTime,
  formatOffset,
  MAX_EXTRA_CLOCKS,
  offsetMinutes,
  type SavedZone,
  searchClockZones,
  zoneCountry,
} from "./model";

export type ClockAction = "up" | "down" | "remove";

/**
 * Where focus goes after a change: a row's button, or the add field. `after` is the saved list
 * the change produces; focus moves once the list shows it, not while the old order is on screen.
 */
export type FocusTarget =
  | { zone: string; action: ClockAction; after: readonly string[] }
  | { field: true; after: readonly string[] }
  | null;

export interface ClockListProps {
  /** The local and workspace clocks, shown first and fixed. */
  fixed: readonly Clock[];
  saved: readonly SavedZone[];
  localZone: string;
  at: number;
  busy: boolean;
  /** The row to mark for a moment, after a map click on a zone that is already a clock. */
  flash: string | null;
  focus: FocusTarget;
  onFocused: () => void;
  onAdd: (zone: string) => void;
  onMove: (index: number, step: -1 | 1) => void;
  onRemove: (index: number) => void;
}

function zoneDetails(zone: string, localZone: string, at: number, extra?: string | null) {
  const country = zoneCountry(zone);
  const offset = offsetMinutes(zone, at);
  return {
    main: [country ? countryName(country) : null, offset === null ? null : formatOffset(offset)]
      .filter(Boolean)
      .join(" · "),
    difference: extra === undefined ? differenceText(zone, localZone, at) : extra,
  };
}

/**
 * The clocks card: a field to add a zone, then every clock in top-bar order. The local and
 * workspace clocks are fixed; added zones move up and down and come off. A saved zone that shows
 * no clock of its own (the same zone as local or the workspace) is listed too, so it can be
 * removed.
 */
export function ClockList({
  fixed,
  saved,
  localZone,
  at,
  busy,
  flash,
  focus,
  onFocused,
  onAdd,
  onMove,
  onRemove,
}: ClockListProps) {
  const fieldId = useId();
  const helpId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const atLimit = saved.length >= MAX_EXTRA_CLOCKS;
  const taken = new Set([
    ...fixed.flatMap((clock) => [clock.zone, ...clock.also]),
    ...saved.map((entry) => entry.zone),
  ]);
  const options = timeZones().filter((zone) => !taken.has(canonicalZone(zone)));

  const savedOrder = saved.map((entry) => entry.saved).join("\n");

  // Put focus back where the change was made, once the list shows the change.
  useEffect(() => {
    if (!focus || focus.after.join("\n") !== savedOrder) return;
    if ("field" in focus) {
      document.getElementById(fieldId)?.focus();
    } else {
      const row = listRef.current?.querySelector(`[data-zone="${CSS.escape(focus.zone)}"]`);
      const button = row?.querySelector<HTMLButtonElement>(`[data-action="${focus.action}"]`);
      if (button && !button.disabled) button.focus();
      else {
        const opposite = focus.action === "up" ? "down" : focus.action === "down" ? "up" : "remove";
        row?.querySelector<HTMLButtonElement>(`[data-action="${opposite}"]`)?.focus();
      }
    }
    onFocused();
  }, [focus, savedOrder, fieldId, onFocused]);

  return (
    <SectionCard
      title="Clocks"
      note={
        <span className="tnum">
          {saved.length} of {MAX_EXTRA_CLOCKS} added
        </span>
      }
      flush
      aria-busy={busy || undefined}
      className="@container/clocks"
    >
      <div className="flex flex-col gap-1.5 px-(--card-pad) pb-3">
        <label htmlFor={fieldId} className="text-muted-foreground text-xs">
          Add a time zone
        </label>
        <div className="max-w-sm">
          <TimeZoneSelect
            id={fieldId}
            value=""
            zones={options}
            disabled={atLimit}
            placeholder={
              atLimit
                ? `${MAX_EXTRA_CLOCKS} of ${MAX_EXTRA_CLOCKS} added`
                : "Search a city or country"
            }
            describedBy={atLimit ? helpId : undefined}
            search={searchClockZones}
            optionIcon={(zone) => <Flag zone={zone} />}
            optionMeta={(zone) => formatClockTime(zone, at)}
            onChange={onAdd}
          />
        </div>
        {atLimit ? (
          <p id={helpId} className="text-muted-foreground text-xs">
            Remove a clock to add another.
          </p>
        ) : null}
      </div>

      <ol ref={listRef} aria-label="Clocks, in top bar order">
        {fixed.map((clock) => (
          <Row
            key={`fixed-${clock.zone}`}
            zone={clock.zone}
            known={clock.known}
            localZone={localZone}
            at={at}
            flash={flash === clock.zone || (flash !== null && clock.also.includes(flash))}
            actions={
              <span className="text-right text-muted-foreground text-xs">
                {clock.roles
                  .map((role) => (role === "local" ? "Local" : "Workspace"))
                  .sort((a) => (a === "Local" ? -1 : 1))
                  .join(" · ")}
              </span>
            }
          />
        ))}
        {saved.map((entry, index) => {
          const city = clockLabel(entry.zone);
          const note =
            entry.duplicateOf === "local"
              ? "Same zone as local"
              : entry.duplicateOf === "workspace"
                ? "Same zone as workspace"
                : entry.duplicateOf === "added"
                  ? "Already added above"
                  : undefined;
          return (
            <Row
              key={`saved-${entry.saved}`}
              zone={entry.zone}
              known={offsetMinutes(entry.zone, at) !== null}
              localZone={localZone}
              at={at}
              note={note}
              flash={flash === entry.zone && entry.duplicateOf === null}
              actions={
                <span className="flex justify-end">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-action="up"
                    aria-label={`Move ${city} up`}
                    disabled={index === 0}
                    onClick={() => onMove(index, -1)}
                  >
                    <ArrowUpIcon aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-action="down"
                    aria-label={`Move ${city} down`}
                    disabled={index === saved.length - 1}
                    onClick={() => onMove(index, 1)}
                  >
                    <ArrowDownIcon aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-action="remove"
                    aria-label={`Remove ${city}`}
                    title="Remove"
                    onClick={() => onRemove(index)}
                  >
                    <XIcon aria-hidden="true" />
                  </Button>
                </span>
              }
            />
          );
        })}
      </ol>
      {saved.length === 0 ? (
        <div className="border-divider border-t">
          <EmptyState
            size="compact"
            icon={GlobeIcon}
            title="No extra clocks yet"
            description="Search above or click the map. They show in the top bar on every page."
          />
        </div>
      ) : null}
    </SectionCard>
  );
}

function Row({
  zone,
  known,
  localZone,
  at,
  note,
  flash,
  actions,
}: {
  zone: string;
  known: boolean;
  localZone: string;
  at: number;
  /** Replaces the country line: why this saved zone shows no clock of its own. */
  note?: string;
  flash: boolean;
  actions: ReactNode;
}) {
  const details = zoneDetails(zone, localZone, at);
  const label = clockLabel(zone);
  return (
    <li
      data-zone={zone}
      data-flash={flash || undefined}
      className="flex min-h-(--row-h) items-center gap-3 border-divider border-t px-(--card-pad) py-2 transition-colors duration-150 data-flash:bg-accent"
    >
      {known ? (
        <Flag zone={zone} className="text-lg" />
      ) : (
        <span aria-hidden="true" className="inline-flex w-[1.25em] shrink-0 justify-center text-lg">
          <GlobeIcon className="size-[1em] text-muted-foreground" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-foreground text-sm">{label}</p>
        <p className="truncate text-muted-foreground text-xs">
          {!known
            ? "This browser doesn't know this time zone"
            : note
              ? `${note} · ${details.main.split(" · ").pop()}`
              : details.main}
          {known && !note && details.difference ? (
            <span className="@max-[40rem]/clocks:hidden"> · {details.difference}</span>
          ) : null}
        </p>
      </div>
      <div className="shrink-0 text-right">
        {known ? (
          <>
            <p className="font-medium text-foreground text-sm tnum">{formatClockTime(zone, at)}</p>
            <p className="text-muted-foreground text-xs">
              {dayWord(dayShift(zone, localZone, at))}
            </p>
          </>
        ) : (
          <p className="font-medium text-muted-foreground text-sm">
            <span aria-hidden="true">—</span>
            <span className="sr-only">Time unavailable</span>
          </p>
        )}
      </div>
      <div className="flex w-21 shrink-0 justify-end">{actions}</div>
    </li>
  );
}
