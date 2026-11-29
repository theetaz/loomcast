import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { useBoard } from "./board-context";
import { DropCell } from "./DropCell";
import { type CalendarEntry, monthOverflow } from "./layout";
import { OpenSlot } from "./OpenSlot";
import { PostChip } from "./PostChip";
import { type CalendarPeriod, longDayLabel, shortDayLabel, targetId, WEEKDAY_LABELS } from "./time";

/** Six weeks around the month. Each day shows up to three entries, then "+n more". */
export function MonthGrid({
  period,
  cells,
}: {
  period: CalendarPeriod;
  cells: Map<string, CalendarEntry[]>;
}) {
  const { today, onShowDay } = useBoard();

  return (
    <ScrollArea orientation="horizontal">
      <div className="grid min-w-140 grid-cols-7">
        {WEEKDAY_LABELS.map((weekday) => (
          <div
            key={weekday}
            className="flex h-11 items-center border-b px-2.5 text-muted-foreground text-sm not-first:border-l"
          >
            {weekday}
          </div>
        ))}
        {period.days.map((day, index) => {
          const target = { day, row: null };
          const { shown, hidden } = monthOverflow(cells.get(targetId(target)) ?? []);
          const inMonth = day.startsWith(period.month);
          const isToday = day === today;
          return (
            <DropCell
              key={day}
              target={target}
              label={longDayLabel(day)}
              disabled={day < today}
              className={cn(
                "flex min-h-28 flex-col gap-0.5 p-1.5",
                isToday && "bg-accent-soft/40",
                index % 7 !== 0 && "border-l",
                index < period.days.length - 7 && "border-b",
              )}
            >
              <span
                className={cn(
                  "mb-0.5 flex h-6 min-w-6 items-center justify-center self-start rounded-sm px-1 font-semibold text-sm tabular-nums",
                  isToday && "bg-primary text-primary-foreground",
                  !isToday && (inMonth ? "text-foreground" : "text-muted-foreground"),
                )}
              >
                <span className="sr-only">{longDayLabel(day)}</span>
                <span aria-hidden="true">{shortDayLabel(day).date}</span>
              </span>
              {shown.map((entry) =>
                entry.kind === "post" ? (
                  <PostChip
                    key={entry.key}
                    post={entry.post}
                    day={day}
                    time={entry.time}
                    variant="compact"
                  />
                ) : (
                  <OpenSlot key={entry.key} slot={entry.slot} day={day} time={entry.time} compact />
                ),
              )}
              {hidden > 0 ? (
                <button
                  type="button"
                  onClick={() => onShowDay(day)}
                  aria-label={`${hidden} more on ${longDayLabel(day)}. Show the week.`}
                  className="h-6 self-start rounded-sm px-1.5 text-muted-foreground text-xs tabular-nums outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  +{hidden} more
                </button>
              ) : null}
            </DropCell>
          );
        })}
      </div>
    </ScrollArea>
  );
}
