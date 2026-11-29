import { useMemo } from "react";
import { useNow } from "@/lib/use-now";

/** "Asia/Colombo" → "Colombo", "America/Argentina/Buenos_Aires" → "Buenos Aires". */
export function cityOf(timeZone: string): string {
  return (timeZone.split("/").pop() ?? timeZone).replaceAll("_", " ");
}

/**
 * The time where the open workspace publishes, such as "Colombo 19:42", so schedules read in
 * the right zone. Wide screens only.
 */
export function LocalTime({ timeZone }: { timeZone: string }) {
  const now = useNow();
  const format = useMemo(() => {
    try {
      return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
    } catch {
      return null;
    }
  }, [timeZone]);
  if (!format) return null;

  return (
    <p className="hidden text-muted-foreground text-sm tnum lg:block">
      <span className="sr-only">Workspace time: </span>
      {cityOf(timeZone)} {format.format(now)}
    </p>
  );
}
