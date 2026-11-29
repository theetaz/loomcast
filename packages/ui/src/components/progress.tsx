import { cn } from "@loomcast/ui/lib/cn";
import { Progress as ProgressPrimitive } from "radix-ui";
import type * as React from "react";

/** A thin bar for how far something has got. Give it an accessible name with `aria-label`. */
function Progress({
  className,
  value,
  indicatorClassName,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root> & { indicatorClassName?: string }) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={value}
      className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-accent", className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={cn(
          "h-full w-full flex-1 bg-primary transition-transform duration-tabs ease-out motion-reduce:transition-none",
          indicatorClassName,
        )}
        // The fill follows the value; it is not a design value.
        style={{ transform: `translateX(-${100 - (value ?? 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
