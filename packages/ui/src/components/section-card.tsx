import { cn } from "@loomcast/ui/lib/cn";
import * as React from "react";

/**
 * The standard page section: a card with a title, an optional quiet note beside it, optional
 * actions on the right and the content below. `flush` drops the side and bottom padding for
 * content that runs edge to edge, such as a table or a list with hairline rows. The title is
 * an h2 by default and names the section for assistive technology.
 */
function SectionCard({
  title,
  note,
  action,
  flush = false,
  headingLevel = 2,
  className,
  contentClassName,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  title: React.ReactNode;
  note?: React.ReactNode;
  action?: React.ReactNode;
  flush?: boolean;
  headingLevel?: 2 | 3;
  contentClassName?: string;
}) {
  const headingId = React.useId();
  const Heading = headingLevel === 2 ? "h2" : "h3";

  return (
    <section
      data-slot="section-card"
      aria-labelledby={headingId}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl bg-card pt-(--card-pad) text-card-foreground shadow-card",
        className,
      )}
      {...props}
    >
      <div className="flex min-h-(--control-h-sm) flex-wrap items-center gap-x-2.5 gap-y-1 px-(--card-pad)">
        <Heading id={headingId} className="text-heading text-foreground">
          {title}
        </Heading>
        {note ? <span className="text-muted-foreground text-sm">{note}</span> : null}
        {action ? <div className="ml-auto flex items-center gap-2">{action}</div> : null}
      </div>
      <div
        data-slot="section-card-content"
        className={cn(
          "min-w-0",
          flush ? "pb-1" : "px-(--card-pad) pb-(--card-pad)",
          contentClassName,
        )}
      >
        {children}
      </div>
    </section>
  );
}

export { SectionCard };
