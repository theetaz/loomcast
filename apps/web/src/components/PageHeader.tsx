import { cn } from "@loomcast/ui/lib/cn";
import type { ReactNode } from "react";

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/**
 * The page's one h1, a line of context under it and the page's actions on the right (quiet
 * outline buttons, at most one primary). Actions wrap below the title on phones.
 */
export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <header className={cn("flex flex-col gap-3 sm:flex-row sm:items-end", className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h1 className="break-words text-display text-foreground">{title}</h1>
        {description ? (
          <div className="text-pretty text-base text-muted-foreground">{description}</div>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

const PAGE_WIDTHS = {
  /** Forms, settings and reading pages. */
  narrow: "max-w-(--content-narrow)",
  /** Dashboards, boards and tables. */
  wide: "max-w-(--content-max)",
} as const;

/**
 * The scrolling content column every page sits in: the theme's page padding, and the gap
 * between sections that every card grid uses too.
 */
export function Page({
  children,
  className,
  width = "narrow",
}: {
  children: ReactNode;
  className?: string;
  width?: keyof typeof PAGE_WIDTHS;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-col gap-(--grid-gap) px-4 pt-5 pb-10 md:px-(--page-pad) md:pt-(--page-pad)",
        PAGE_WIDTHS[width],
        className,
      )}
    >
      {children}
    </div>
  );
}
