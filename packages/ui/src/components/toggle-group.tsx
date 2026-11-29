import { toggleVariants } from "@loomcast/ui/components/toggle";
import { cn } from "@loomcast/ui/lib/cn";
import type { VariantProps } from "class-variance-authority";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import * as React from "react";

/**
 * A segmented control: one row of mutually exclusive choices, such as a period or a view.
 * The default `segmented` style sits in a muted well with the chosen item raised; `outline`
 * joins bordered buttons. Use it instead of a row of chips.
 */
type ToggleGroupStyle = VariantProps<typeof toggleVariants> & {
  appearance?: "segmented" | "outline";
};

const ToggleGroupContext = React.createContext<ToggleGroupStyle>({
  size: "default",
  variant: "default",
  appearance: "segmented",
});

function ToggleGroup({
  className,
  variant,
  size,
  appearance = "segmented",
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> & ToggleGroupStyle) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-appearance={appearance}
      className={cn(
        "group/toggle-group flex w-fit items-center",
        appearance === "segmented" && "gap-0.5 rounded-md bg-muted p-0.5",
        appearance === "outline" && "rounded-md",
        className,
      )}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size, appearance }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  );
}

function ToggleGroupItem({
  className,
  children,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> & VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext);
  const segmented = context.appearance === "segmented";

  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={context.variant ?? variant}
      data-size={context.size ?? size}
      className={cn(
        toggleVariants({
          variant: segmented ? "default" : "outline",
          size: context.size ?? size ?? (segmented ? "sm" : "default"),
        }),
        "min-w-0 flex-1 shrink-0 focus:z-10 focus-visible:z-10",
        segmented &&
          "rounded-sm hover:bg-transparent data-[state=on]:bg-card data-[state=on]:shadow-raised dark:data-[state=on]:bg-accent",
        !segmented &&
          "rounded-none shadow-none first:rounded-l-md last:rounded-r-md not-first:border-l-0",
        className,
      )}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  );
}

export { ToggleGroup, ToggleGroupItem };
