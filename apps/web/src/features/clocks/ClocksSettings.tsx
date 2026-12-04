import { useCallback, useEffect, useMemo, useState } from "react";
import { useMe } from "@/features/auth/queries";
import { SettingsSection } from "@/features/settings/SettingsSection";
import { useShellScope } from "@/features/workspace/current";
import { useMinute } from "@/lib/use-minute";
import { ClockList, type FocusTarget } from "./ClockList";
import { ClockMap } from "./ClockMap";
import {
  browserZone,
  canonicalZone,
  clockLabel,
  isKnownZone,
  MAX_EXTRA_CLOCKS,
  resolveClocks,
  savedZones,
} from "./model";
import { clockZonesOf, useSetClockZones } from "./queries";

const FLASH_MS = 1200;

/**
 * Account settings › Clocks: the extra time zones a user keeps in the top bar, the same in every
 * workspace. A map to pick from, and a list to add, order and remove them. Every change saves at
 * once.
 */
export function ClocksSettings() {
  const me = useMe();
  const scope = useShellScope();
  const workspace = scope.kind === "workspace" ? scope.workspace : null;
  const at = useMinute();
  const localZone = useMemo(() => browserZone(), []);
  const extras = clockZonesOf(me);
  const save = useSetClockZones();
  const [status, setStatus] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const [focus, setFocus] = useState<FocusTarget>(null);
  const onFocused = useCallback(() => setFocus(null), []);

  const clocks = useMemo(
    () => resolveClocks({ workspaceZone: workspace?.timeZone ?? null, localZone, extras, at }),
    [workspace?.timeZone, localZone, extras, at],
  );
  const fixed = clocks.filter((clock) => clock.roles.length > 0);
  const saved = useMemo(() => savedZones(extras, clocks), [extras, clocks]);
  const atLimit = extras.length >= MAX_EXTRA_CLOCKS;

  useEffect(() => {
    if (flash === null) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  const add = (zone: string) => {
    const canonical = canonicalZone(zone);
    const taken = clocks.some(
      (clock) => clock.zone === canonical || clock.also.includes(canonical),
    );
    if (atLimit || taken || !isKnownZone(canonical)) {
      if (taken) setFlash(canonical);
      return;
    }
    const city = clockLabel(canonical);
    save.mutate({
      timeZones: [...extras, canonical],
      toast: { title: "Clock added", description: city },
    });
    setStatus(`Added ${city}`);
  };

  const move = (index: number, step: -1 | 1) => {
    const target = index + step;
    const zone = extras[index];
    if (zone === undefined || target < 0 || target >= extras.length) return;
    const next = [...extras];
    next.splice(index, 1);
    next.splice(target, 0, zone);
    save.mutate({ timeZones: next });
    setStatus(
      `Moved ${clockLabel(zone)} ${step < 0 ? "up" : "down"}, now ${target + 1} of ${next.length}`,
    );
    setFocus({ zone: canonicalZone(zone), action: step < 0 ? "up" : "down", after: next });
  };

  const remove = (index: number) => {
    const zone = extras[index];
    if (zone === undefined) return;
    const next = extras.filter((_, position) => position !== index);
    const city = clockLabel(zone);
    save.mutate({ timeZones: next, toast: { title: "Clock removed", description: city } });
    setStatus(`Removed ${city}`);
    const neighbour = next[index] ?? next[index - 1];
    setFocus(
      neighbour === undefined
        ? { field: true, after: next }
        : { zone: canonicalZone(neighbour), action: "remove", after: next },
    );
  };

  return (
    <SettingsSection
      title="World clocks"
      description="The top bar always shows your local time and the open workspace's publishing time. Add up to 5 more time zones; they follow you into every workspace."
    >
      <div className="flex flex-col gap-(--grid-gap)">
        <ClockMap
          clocks={clocks}
          workspace={workspace}
          at={at}
          atLimit={atLimit}
          onAdd={add}
          onExisting={setFlash}
        />
        <ClockList
          fixed={fixed}
          saved={saved}
          localZone={localZone}
          at={at}
          busy={save.isPending}
          flash={flash}
          focus={focus}
          onFocused={onFocused}
          onAdd={add}
          onMove={move}
          onRemove={remove}
        />
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>
    </SettingsSection>
  );
}
