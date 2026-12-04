import { cn } from "@loomcast/ui/lib/cn";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";

// Quiet by default: one primary action per view, everything else outline or ghost.
const buttonVariants = cva(
  [
    "group/button pressable inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent bg-clip-padding font-medium text-sm outline-none select-none",
    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
    "disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
    "aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/30",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  ],
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-button hover:bg-[color-mix(in_srgb,var(--primary)_90%,var(--foreground))]",
        outline:
          "border-border bg-card text-foreground shadow-card hover:bg-muted aria-expanded:bg-muted dark:border-input dark:bg-muted/40 dark:hover:bg-muted",
        secondary: "bg-secondary text-secondary-foreground hover:bg-accent aria-expanded:bg-accent",
        ghost:
          "text-text-2 hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/16 focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-(--control-h) px-(--control-px) has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        xs: "h-6 gap-1 rounded-sm px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
        sm: "h-(--control-h-sm) gap-1 px-2.5 text-sm has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-(--control-h-lg) gap-2 px-4 text-base",
        icon: "size-(--control-h)",
        "icon-xs": "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-(--control-h-sm) [&_svg:not([class*='size-'])]:size-3.5",
        "icon-lg": "size-(--control-h-lg)",
      },
    },
    compoundVariants: [
      {
        variant: "ghost",
        size: ["icon", "icon-xs", "icon-sm", "icon-lg"],
        className: "text-muted-foreground",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

/**
 * A button label that changes with the button's state (Save → Saving…, Copy → Copied) without
 * changing the button's width. Every label in `labels` sits in the same grid cell and only the
 * current one (`children`) is visible, so the button is always as wide as its longest label and
 * nothing beside it moves when the label changes. Hidden labels are out of the accessible name.
 */
function ButtonLabel({
  labels,
  children,
  className,
}: {
  /** Every label the button can show. */
  labels: readonly string[];
  /** The label to show now. */
  children: string;
  className?: string;
}) {
  return (
    <span data-slot="button-label" className={cn("inline-grid justify-items-center", className)}>
      <span className="col-start-1 row-start-1">{children}</span>
      {labels
        .filter((label) => label !== children)
        .map((label) => (
          <span key={label} aria-hidden="true" className="invisible col-start-1 row-start-1">
            {label}
          </span>
        ))}
    </span>
  );
}

export { Button, ButtonLabel, buttonVariants };
