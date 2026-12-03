import type { PortfolioHealthState, TaskSeverity } from "@loomcast/contracts";
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
import { cn } from "@loomcast/ui/lib/cn";
import type { ComponentProps } from "react";

// How a workspace's health reads, everywhere it is shown. Kept small: the sidebar imports it.

export const HEALTH: Record<PortfolioHealthState, { label: string; tone: StatusTone }> = {
  at_risk: { label: "At risk", tone: "red" },
  attention: { label: "Needs attention", tone: "amber" },
  on_track: { label: "On track", tone: "green" },
  not_set_up: { label: "Not set up", tone: "gray" },
  archived: { label: "Archived", tone: "gray" },
};

/** Most urgent first, for sorting. */
export const HEALTH_ORDER: readonly PortfolioHealthState[] = [
  "at_risk",
  "attention",
  "on_track",
  "not_set_up",
  "archived",
];

export const SEVERITY_TONE: Record<TaskSeverity, StatusTone | null> = {
  critical: "red",
  warning: "amber",
  info: null,
};

/** Whether a workspace's health should catch the eye. */
export function needsAttention(state: PortfolioHealthState): boolean {
  return state === "at_risk" || state === "attention";
}

/** A health state in words beside its tone dot, like `StatusPill`. */
export function HealthPill({
  state,
  className,
  ...props
}: { state: PortfolioHealthState } & Omit<ComponentProps<"span">, "children">) {
  const { label, tone } = HEALTH[state];
  return (
    <span
      data-slot="health-pill"
      data-health={state}
      className={cn(
        "inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm text-text-2",
        className,
      )}
      {...props}
    >
      <StatusDot tone={tone} />
      {label}
    </span>
  );
}
