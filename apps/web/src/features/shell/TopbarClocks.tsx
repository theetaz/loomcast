import type { Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@loomcast/ui/components/popover";
import { Link } from "@tanstack/react-router";
import { HouseIcon, Settings2Icon } from "lucide-react";
import { useMemo, useState } from "react";
import { useMe } from "@/features/auth/queries";
import { Flag } from "@/features/clocks/Flag";
import {
  browserZone,
  type Clock,
  clockDateTime,
  clockLabel,
  countryName,
  dayShift,
  dayWord,
  formatClockDate,
  formatClockTime,
  formatOffset,
  formatWeekday,
  offsetMinutes,
  resolveClocks,
  zoneCountry,
  zoneDisplayName,
} from "@/features/clocks/model";
import { clockZonesOf } from "@/features/clocks/queries";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";
import { useMinute } from "@/lib/use-minute";

/** How many clocks fit inline, and whether they drop their city names, by header width. */
export function inlineClocks(headerWidth: number): { count: number; compact: boolean } {
  if (headerWidth < 480) return { count: 1, compact: true };
  if (headerWidth < 720) return { count: 2, compact: true };
  if (headerWidth < 960) return { count: 2, compact: false };
  if (headerWidth < 1160) return { count: 3, compact: false };
  if (headerWidth < 1400) return { count: 4, compact: false };
  if (headerWidth < 1600) return { count: 5, compact: false };
  return { count: Number.POSITIVE_INFINITY, compact: false };
}

function roleText(clock: Clock, workspace: Workspace | null): string {
  const local = clock.roles.includes("local");
  const publishes = clock.roles.includes("workspace") && workspace;
  if (local && publishes) return `Local time, and ${workspace.name} publishes in the same time`;
  if (local) return "Local time";
  if (publishes) return `${workspace.name} publishes in`;
  return "";
}

/** "Local time · Asia/Colombo · Sri Lanka · UTC+5:30 · Fri 4 Dec" */
function clockTitle(clock: Clock, workspace: Workspace | null, at: number): string {
  const country = zoneCountry(clock.zone);
  const offset = offsetMinutes(clock.zone, at);
  return [
    roleText(clock, workspace),
    zoneDisplayName(clock.zone),
    country ? countryName(country) : null,
    offset === null ? null : formatOffset(offset),
    formatClockDate(clock.zone, at),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Words before a clock for screen readers: "Unfolded time: ", "Local time: ". */
function spokenRole(clock: Clock, workspace: Workspace | null): string {
  if (clock.roles.includes("local")) return "Local time: ";
  if (clock.roles.includes("workspace") && workspace) return `${workspace.name} time: `;
  return "";
}

/**
 * The button's spoken name: "Clocks. Unfolded time: New York 09:12, Local time: Colombo
 * Saturday 19:42, London 14:12, 2 more." Given in full, because the visible chips are inline
 * pieces that assistive technology would run together ("New York09:12").
 */
export function spokenClocks(
  shown: readonly Clock[],
  hidden: number,
  workspace: Workspace | null,
  localZone: string,
  at: number,
): string {
  const parts = shown.map((clock) => {
    const shift = dayShift(clock.zone, localZone, at);
    const day = shift === 0 ? "" : ` ${formatWeekday(clock.zone, at, true)}`;
    return `${spokenRole(clock, workspace)}${clockLabel(clock.zone)}${day} ${formatClockTime(clock.zone, at)}`;
  });
  if (hidden > 0) parts.push(`${hidden} more`);
  return `Clocks. ${parts.join(", ")}`;
}

function RoleMark({ clock, workspace }: { clock: Clock; workspace: Workspace | null }) {
  if (clock.roles.includes("local")) {
    return <HouseIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />;
  }
  if (clock.roles.includes("workspace") && workspace) {
    return (
      <span aria-hidden="true" className="inline-flex shrink-0">
        <WorkspaceAvatar workspace={workspace} className="size-3.5 text-[0.5rem]" />
      </span>
    );
  }
  return null;
}

function Chip({
  clock,
  workspace,
  localZone,
  at,
  compact,
}: {
  clock: Clock;
  workspace: Workspace | null;
  localZone: string;
  at: number;
  compact: boolean;
}) {
  const shift = dayShift(clock.zone, localZone, at);
  const label = clockLabel(clock.zone);
  // A clock without a flag keeps its name even when compact, or it would be a bare globe.
  const showLabel = !compact || zoneCountry(clock.zone) === null;
  return (
    <span
      data-clock={clock.zone}
      title={clockTitle(clock, workspace, at)}
      className="inline-flex items-center gap-1.5 whitespace-nowrap"
    >
      <RoleMark clock={clock} workspace={workspace} />
      <Flag zone={clock.zone} />
      {showLabel ? <span className="max-w-24 truncate text-muted-foreground">{label}</span> : null}
      {shift !== 0 ? (
        <span className="text-muted-foreground text-xs">{formatWeekday(clock.zone, at)}</span>
      ) : null}
      <time dateTime={clockDateTime(clock.zone, at)} className="text-foreground">
        {formatClockTime(clock.zone, at)}
      </time>
    </span>
  );
}

/**
 * The clocks in the top bar: the open workspace's publishing time, the viewer's local time and
 * the zones they added in settings, as one button that opens the full list. How many show inline
 * follows the bar's width; the rest are counted ("+2"). Nothing here is a live region, so a
 * screen reader hears the times only when it reads the button.
 */
export function TopbarClocks({
  workspace,
  headerWidth,
}: {
  workspace: Workspace | null;
  headerWidth: number;
}) {
  const me = useMe();
  const at = useMinute();
  const [open, setOpen] = useState(false);
  const localZone = useMemo(() => browserZone(), []);
  const extras = clockZonesOf(me);
  const clocks = useMemo(
    () =>
      resolveClocks({
        workspaceZone: workspace?.timeZone ?? null,
        localZone,
        extras,
        at,
      }).filter((clock) => clock.known),
    [workspace?.timeZone, localZone, extras, at],
  );
  const { count, compact } = inlineClocks(headerWidth);
  const shown = clocks.slice(0, count);
  const hidden = clocks.length - shown.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="topbar-clocks"
          aria-label={spokenClocks(shown, hidden, workspace, localZone, at)}
          className="inline-flex h-(--control-h-sm) min-w-0 shrink-0 items-center gap-3.5 rounded-md px-2 text-sm tnum outline-none transition-colors hover:bg-accent focus-visible:shadow-focus data-[state=open]:bg-accent"
        >
          {shown.map((clock) => (
            <Chip
              key={clock.zone}
              clock={clock}
              workspace={workspace}
              localZone={localZone}
              at={at}
              compact={compact}
            />
          ))}
          {hidden > 0 ? <span className="text-muted-foreground text-xs">+{hidden}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(20rem,calc(100vw-1.5rem))] p-0">
        <h2 className="px-3 pt-3 pb-2 text-heading">Clocks</h2>
        <ul aria-label="Clocks">
          {clocks.map((clock) => (
            <ClockRow key={clock.zone} clock={clock} localZone={localZone} at={at} />
          ))}
        </ul>
        <div className="border-divider border-t p-1">
          {extras.length === 0 ? (
            <p className="px-2 py-2 text-muted-foreground text-xs">
              Add up to 5 more time zones in settings.
            </p>
          ) : null}
          <Button asChild variant="ghost" size="sm" className="w-full justify-start">
            <Link to="/settings/clocks" onClick={() => setOpen(false)}>
              <Settings2Icon aria-hidden="true" />
              Edit clocks
            </Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ClockRow({ clock, localZone, at }: { clock: Clock; localZone: string; at: number }) {
  const country = zoneCountry(clock.zone);
  const offset = offsetMinutes(clock.zone, at);
  const details = [
    country ? countryName(country) : null,
    offset === null ? null : formatOffset(offset),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li
      data-clock={clock.zone}
      className="flex items-center gap-2.5 border-divider border-t px-3 py-2"
    >
      <Flag zone={clock.zone} className="text-base" />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium text-foreground text-sm">
            {clockLabel(clock.zone)}
          </span>
          {clock.roles.includes("local") ? <RoleTag>Local</RoleTag> : null}
          {clock.roles.includes("workspace") ? <RoleTag>Workspace</RoleTag> : null}
        </p>
        <p className="truncate text-muted-foreground text-xs">{details}</p>
      </div>
      <div className="shrink-0 text-right">
        <time
          dateTime={clockDateTime(clock.zone, at)}
          className="block font-medium text-foreground text-sm tnum"
        >
          {formatClockTime(clock.zone, at)}
        </time>
        <span className="text-muted-foreground text-xs">
          {dayWord(dayShift(clock.zone, localZone, at))}
        </span>
      </div>
    </li>
  );
}

function RoleTag({ children }: { children: string }) {
  return (
    <span className="shrink-0 rounded-sm bg-muted px-1 py-px font-medium text-2xs text-text-2">
      {children}
    </span>
  );
}
