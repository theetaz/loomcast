import type { Workspace } from "@loomcast/contracts";
import { Popover, PopoverAnchor, PopoverContent } from "@loomcast/ui/components/popover";
import { cn } from "@loomcast/ui/lib/cn";
import { HouseIcon } from "lucide-react";
import { type PointerEvent, useMemo, useState } from "react";
import { WorkspaceAvatar } from "@/features/workspace/WorkspaceAvatar";
import { BORDERS_PATH, LAND_PATH, MAP_VIEWBOX } from "./data/world.gen";
import { Flag } from "./Flag";
import {
  HIT_RADIUS,
  MAP_HEIGHT,
  MAP_WIDTH,
  type MapZone,
  mapZones,
  nearestZones,
  nightPath,
  zonePoint,
} from "./map";
import { type Clock, clockLabel, formatClockTime } from "./model";

export interface ClockMapProps {
  clocks: readonly Clock[];
  workspace: Workspace | null;
  at: number;
  /** No more zones can be added: clicks do nothing and the hint says so. */
  atLimit: boolean;
  onAdd: (zone: string) => void;
  /** A click landed on a zone that is already a clock: point at its row. */
  onExisting: (zone: string) => void;
}

interface Chooser {
  x: number;
  y: number;
  zones: MapZone[];
}

const percent = (value: number, total: number) => `${(value / total) * 100}%`;

/** "Added", "Local", "Workspace" or "Local · Workspace" for a zone that is already a clock. */
function clockRoleWord(clock: Clock): string {
  if (clock.roles.length === 0) return "Added";
  return clock.roles
    .map((role) => (role === "local" ? "Local" : "Workspace"))
    .sort((a) => (a === "Local" ? -1 : 1))
    .join(" · ");
}

/**
 * A world map of the clocks: every zone the browser knows as a quiet dot, the clocks as marks
 * that differ by shape (a filled dot for an added zone, a ring for local time, a diamond for the
 * workspace), and night shaded in. Clicking near a dot adds that zone; where several are close,
 * or on any touch, a chooser lists the nearest. The map is a pointer shortcut only: the list and
 * the search field below do everything it does, so it is an image to assistive technology.
 */
export function ClockMap({ clocks, workspace, at, atLimit, onAdd, onExisting }: ClockMapProps) {
  const [touch, setTouch] = useState(false);
  const [hover, setHover] = useState<MapZone | null>(null);
  const [chooser, setChooser] = useState<Chooser | null>(null);
  const zones = mapZones();
  const dots = useMemo(
    () => zones.map((zone) => `M${zone.x.toFixed(1)} ${zone.y.toFixed(1)}h0`).join(""),
    [zones],
  );
  const night = useMemo(() => nightPath(at), [at]);

  const owners = useMemo(() => {
    const map = new Map<string, Clock>();
    for (const clock of clocks) {
      map.set(clock.zone, clock);
      for (const zone of clock.also) map.set(zone, clock);
    }
    return map;
  }, [clocks]);

  // Paint order: added zones, then the workspace, then local time on top.
  const marks = useMemo(() => {
    const rank = (clock: Clock) =>
      clock.roles.includes("local") ? 2 : clock.roles.includes("workspace") ? 1 : 0;
    return clocks
      .filter((clock) => clock.known)
      .map((clock) => ({ clock, point: zonePoint(clock.zone) }))
      .filter((entry): entry is { clock: Clock; point: MapZone } => entry.point !== null)
      .sort((a, b) => rank(a.clock) - rank(b.clock));
  }, [clocks]);

  const pointIn = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || atLimit) {
      if (hover) setHover(null);
      return;
    }
    const { x, y, width } = pointIn(event);
    const [nearest] = nearestZones(x, y, width, HIT_RADIUS.mouse, zones);
    if (nearest?.zone !== hover?.zone) setHover(nearest ?? null);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const isTouch = event.pointerType === "touch";
    if (isTouch !== touch) setTouch(isTouch);
    if (atLimit) return;
    const { x, y, width } = pointIn(event);
    const found = nearestZones(x, y, width, isTouch ? HIT_RADIUS.touch : HIT_RADIUS.mouse, zones);
    if (found.length === 0) {
      setChooser(null);
      return;
    }
    const [only] = found;
    if (!isTouch && found.length === 1 && only) {
      if (owners.has(only.zone)) onExisting(only.zone);
      else onAdd(only.zone);
      return;
    }
    setChooser({ x, y, zones: found });
  };

  const mapLabel = `World map of your clocks: ${marks
    .map(({ clock }) => {
      const roles = clock.roles.map((role) => (role === "local" ? "local" : "workspace"));
      return `${clockLabel(clock.zone)}${roles.length ? ` (${roles.join(", ")})` : ""}`;
    })
    .join(", ")}`;

  return (
    <div className="@container/map overflow-hidden rounded-xl bg-card shadow-card">
      <Popover open={chooser !== null} onOpenChange={(open) => (open ? null : setChooser(null))}>
        <div
          role="img"
          aria-label={mapLabel}
          data-testid="clock-map"
          onPointerMove={onPointerMove}
          onPointerLeave={() => setHover(null)}
          onPointerUp={onPointerUp}
          className={cn(
            "relative aspect-[5/2] w-full touch-manipulation select-none",
            hover && !atLimit && "cursor-pointer",
          )}
        >
          <svg viewBox={MAP_VIEWBOX} aria-hidden="true" className="absolute inset-0 size-full">
            <path d={LAND_PATH} className="fill-accent" />
            <path
              d={BORDERS_PATH}
              className="fill-none stroke-card"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            <path d={night} className="fill-black/8 dark:fill-black/35" />
            <path
              d={dots}
              className="fill-none stroke-muted-foreground/50"
              strokeWidth="3"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          <div className="pointer-events-none absolute inset-0">
            {marks.map(({ clock, point }) => (
              <Mark key={clock.zone} clock={clock} point={point} workspace={workspace} at={at} />
            ))}
            {hover && !atLimit ? (
              <div
                className="absolute"
                style={{ left: percent(hover.x, MAP_WIDTH), top: percent(hover.y, MAP_HEIGHT) }}
              >
                <span className="absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/25 ring-1 ring-primary" />
                <span className="absolute bottom-2.5 left-0 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-sm bg-card/90 px-1 py-px font-medium text-foreground text-xs shadow-card">
                  {clockLabel(hover.zone)} ·{" "}
                  <span className="tnum text-text-2">{formatClockTime(hover.zone, at)}</span>
                </span>
              </div>
            ) : null}
          </div>

          {chooser ? (
            <PopoverAnchor asChild>
              <span
                className="pointer-events-none absolute size-0"
                style={{ left: chooser.x, top: chooser.y }}
              />
            </PopoverAnchor>
          ) : null}
        </div>
        <PopoverContent side="top" className="w-64 p-1" data-testid="clock-map-chooser">
          <p className="px-2 py-1.5 text-muted-foreground text-small">Time zones near here</p>
          {chooser?.zones.map((zone) => {
            const owner = owners.get(zone.zone);
            return (
              <button
                key={zone.zone}
                type="button"
                disabled={owner !== undefined}
                onClick={() => {
                  setChooser(null);
                  onAdd(zone.zone);
                }}
                className="flex h-(--menu-item-h) w-full items-center gap-2 rounded-sm px-2 text-control outline-none hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-60"
              >
                <Flag zone={zone.zone} />
                <span className="min-w-0 flex-1 truncate text-left">{clockLabel(zone.zone)}</span>
                <span className="text-muted-foreground tnum">
                  {owner ? clockRoleWord(owner) : formatClockTime(zone.zone, at)}
                </span>
              </button>
            );
          })}
        </PopoverContent>
      </Popover>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-divider border-t px-(--card-pad) py-2.5 text-muted-foreground text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-3 rounded-full bg-primary ring-2 ring-card" />
          Added
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-3 rounded-full bg-card ring-2 ring-foreground" />
          Local
        </span>
        {workspace ? (
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2.5 rotate-45 rounded-[2px] bg-foreground ring-2 ring-card"
            />
            Workspace
          </span>
        ) : null}
        <span aria-live="polite" className="ml-auto">
          {atLimit
            ? "5 of 5 added. Remove one to add another."
            : touch
              ? "Tap the map to add a time zone."
              : "Click the map to add a time zone."}
        </span>
      </div>
    </div>
  );
}

function Mark({
  clock,
  point,
  workspace,
  at,
}: {
  clock: Clock;
  point: MapZone;
  workspace: Workspace | null;
  at: number;
}) {
  const local = clock.roles.includes("local");
  const isWorkspace = !local && clock.roles.includes("workspace");
  const flip = point.x / MAP_WIDTH > 0.78;
  return (
    <div
      data-mark={clock.zone}
      data-role={local ? "local" : isWorkspace ? "workspace" : "added"}
      className="absolute"
      style={{ left: percent(point.x, MAP_WIDTH), top: percent(point.y, MAP_HEIGHT) }}
    >
      <span
        className={cn(
          "absolute -translate-x-1/2 -translate-y-1/2",
          local
            ? "size-3 rounded-full bg-card ring-2 ring-foreground"
            : isWorkspace
              ? "size-2.5 rotate-45 rounded-[2px] bg-foreground ring-2 ring-card"
              : "size-3 rounded-full bg-primary ring-2 ring-card",
        )}
      />
      <span
        className={cn(
          "absolute top-0 inline-flex -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-sm bg-card/90 px-1 py-px font-medium text-foreground text-xs shadow-card @max-[36rem]/map:hidden",
          flip ? "right-2.5" : "left-2.5",
        )}
      >
        {local ? (
          <HouseIcon aria-hidden="true" className="size-3 text-muted-foreground" />
        ) : isWorkspace && workspace ? (
          <WorkspaceAvatar workspace={workspace} className="size-3 text-[0.45rem]" />
        ) : null}
        {clockLabel(clock.zone)}
        <span className="tnum text-text-2">{formatClockTime(clock.zone, at)}</span>
      </span>
    </div>
  );
}
