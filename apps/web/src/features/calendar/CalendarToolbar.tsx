import type { Channel } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GlobeIcon,
  LayersIcon,
  RadioTowerIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { PlatformDot, platformLabel } from "@/features/channels/platforms";
import type { SeriesOption } from "@/features/library/queries";
import type { CalendarView, CalendarZoneMode } from "./search";

export interface CalendarToolbarProps {
  view: CalendarView;
  label: string;
  /** Whether the period shown contains today. */
  showsToday: boolean;
  onViewChange: (view: CalendarView) => void;
  onPrevious: () => void;
  onNext: () => void;
  onToday: () => void;
  /** Filters, on the right. */
  children?: ReactNode;
  /** The page's action, last. */
  action?: ReactNode;
}

/** Today, previous and next, the period, then the filters and the week or month switch. */
export function CalendarToolbar({
  view,
  label,
  showsToday,
  onViewChange,
  onPrevious,
  onNext,
  onToday,
  children,
  action,
}: CalendarToolbarProps) {
  const unit = view === "week" ? "week" : "month";
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
      <Button variant="outline" onClick={onToday} disabled={showsToday} aria-keyshortcuts="T">
        Today
      </Button>
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="icon"
          onClick={onPrevious}
          aria-label={`Previous ${unit}`}
          aria-keyshortcuts="ArrowLeft"
        >
          <ChevronLeftIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={onNext}
          aria-label={`Next ${unit}`}
          aria-keyshortcuts="ArrowRight"
        >
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </div>
      <h2 aria-live="polite" className="mr-auto min-w-0 truncate text-title text-foreground">
        {label}
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <ToggleGroup
          type="single"
          value={view}
          onValueChange={(next) => {
            if (next) onViewChange(next === "month" ? "month" : "week");
          }}
          aria-label="View"
        >
          <ToggleGroupItem value="week">Week</ToggleGroupItem>
          <ToggleGroupItem value="month">Month</ToggleGroupItem>
        </ToggleGroup>
        {action}
      </div>
    </div>
  );
}

export interface CalendarFiltersProps {
  channels: Channel[];
  channelIds: string[];
  onChannelsChange: (ids: string[]) => void;
  series: SeriesOption[];
  seriesIds: string[];
  onSeriesChange: (ids: string[]) => void;
  zoneMode: CalendarZoneMode;
  workspaceZone: string;
  localZone: string;
  /** The filtered series' time zone; null when they don't share one. */
  seriesZone: string | null;
  onZoneChange: (mode: CalendarZoneMode) => void;
  onClear: () => void;
}

function toggle(ids: readonly string[], id: string, on: boolean): string[] {
  const next = ids.filter((entry) => entry !== id);
  return on ? [...next, id] : next;
}

/** Channel and series filters, and the clock the grid follows. */
export function CalendarFilters({
  channels,
  channelIds,
  onChannelsChange,
  series,
  seriesIds,
  onSeriesChange,
  zoneMode,
  workspaceZone,
  localZone,
  seriesZone,
  onZoneChange,
  onClear,
}: CalendarFiltersProps) {
  const [firstChannel] = channelIds;
  const channelSummary =
    channelIds.length === 0
      ? "All channels"
      : channelIds.length === 1 && firstChannel
        ? (channels.find((channel) => channel.id === firstChannel)?.displayName ?? "1 channel")
        : `${channelIds.length} channels`;

  const [firstSeries] = seriesIds;
  const seriesSummary =
    seriesIds.length === 0
      ? "All series"
      : seriesIds.length === 1 && firstSeries
        ? (series.find((option) => option.series.id === firstSeries)?.series.name ?? "1 series")
        : `${seriesIds.length} series`;

  const mode: CalendarZoneMode =
    zoneMode === "series" && seriesZone === null ? "workspace" : zoneMode;
  const zone =
    mode === "series" && seriesZone ? seriesZone : mode === "local" ? localZone : workspaceZone;

  return (
    <search aria-label="Filter the calendar" className="flex flex-wrap items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className={cn("max-w-52", channelIds.length > 0 && "text-foreground")}
            aria-label={`Channels: ${channelSummary}`}
          >
            <RadioTowerIcon aria-hidden="true" />
            <span className="truncate">{channelSummary}</span>
            <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-60">
          <DropdownMenuLabel>Channels</DropdownMenuLabel>
          {channels.length === 0 ? (
            <DropdownMenuItem disabled>No channels yet</DropdownMenuItem>
          ) : null}
          {channels.map((channel) => (
            <DropdownMenuCheckboxItem
              key={channel.id}
              checked={channelIds.includes(channel.id)}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) =>
                onChannelsChange(toggle(channelIds, channel.id, checked === true))
              }
            >
              <PlatformDot platform={channel.platform} />
              <span className="min-w-0 truncate">{channel.displayName}</span>
              <span className="ml-auto pl-3 text-small text-muted-foreground">
                {platformLabel(channel.platform)}
              </span>
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={channelIds.length === 0}
            onSelect={() => onChannelsChange([])}
          >
            All channels
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className={cn("max-w-52", seriesIds.length > 0 && "text-foreground")}
            aria-label={`Series: ${seriesSummary}`}
          >
            <LayersIcon aria-hidden="true" />
            <span className="truncate">{seriesSummary}</span>
            <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-60">
          <DropdownMenuLabel>Series</DropdownMenuLabel>
          {series.length === 0 ? <DropdownMenuItem disabled>No series yet</DropdownMenuItem> : null}
          {series.map(({ series: entry }) => (
            <DropdownMenuCheckboxItem
              key={entry.id}
              checked={seriesIds.includes(entry.id)}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) =>
                onSeriesChange(toggle(seriesIds, entry.id, checked === true))
              }
            >
              <span className="min-w-0 truncate">{entry.name}</span>
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={seriesIds.length === 0} onSelect={() => onSeriesChange([])}>
            All series
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="max-w-64" aria-label={`Time zone: ${zone}`}>
            <GlobeIcon aria-hidden="true" />
            <span className="truncate">
              {mode === "series"
                ? "Series time"
                : mode === "local"
                  ? "Your time"
                  : "Workspace time"}
              <span className="text-muted-foreground"> · {zone.replaceAll("_", " ")}</span>
            </span>
            <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-64">
          <DropdownMenuLabel>Show times in</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={mode}
            onValueChange={(value) =>
              onZoneChange(value === "series" || value === "local" ? value : "workspace")
            }
          >
            <DropdownMenuRadioItem value="workspace">
              Workspace time zone
              <span className="ml-auto pl-3 text-small text-muted-foreground">{workspaceZone}</span>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="local">
              Your time zone
              <span className="ml-auto pl-3 text-small text-muted-foreground">{localZone}</span>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="series" disabled={seriesZone === null}>
              Series time zone
              <span className="ml-auto pl-3 text-small text-muted-foreground">
                {seriesZone ?? "Pick one series"}
              </span>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {channelIds.length > 0 || seriesIds.length > 0 ? (
        <Button variant="ghost" onClick={onClear}>
          <XIcon aria-hidden="true" />
          Clear filters
        </Button>
      ) : null}
    </search>
  );
}
