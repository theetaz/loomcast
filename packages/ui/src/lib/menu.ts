/**
 * Class strings shared by the dropdown menu and the context menu, so the two
 * menus look and behave the same. Each menu adds its own Radix
 * `transform-origin` and available-height variables to the content.
 */

// Items highlight instantly: list navigation is too frequent to animate.
export const itemClassName =
  "relative flex h-(--menu-item-h) cursor-default items-center gap-2 rounded-sm px-2 text-sm text-text-2 outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-foreground data-inset:pl-7 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:text-muted-foreground data-highlighted:[&_svg]:text-text-2 [&_svg:not([class*='size-'])]:size-3.5";

/** Added to an item with `data-variant="destructive"`. */
export const destructiveItemClassName =
  "data-[variant=destructive]:text-destructive data-[variant=destructive]:data-highlighted:bg-destructive/10 data-[variant=destructive]:data-highlighted:text-destructive data-[variant=destructive]:*:[svg]:text-destructive!";

export const contentClassName =
  "z-50 min-w-48 overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-pop outline-none";

export const labelClassName =
  "px-2 pt-1.5 pb-1 font-medium text-xs text-muted-foreground data-inset:pl-7";

export const separatorClassName = "-mx-1 my-1 h-px bg-divider";

export const shortcutClassName = "ml-auto pl-3 font-mono text-2xs text-muted-foreground";
