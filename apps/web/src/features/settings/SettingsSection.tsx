import { cn } from "@loomcast/ui/lib/cn";
import type { LucideIcon } from "lucide-react";
import { type ReactNode, useId } from "react";

export interface SettingsSectionProps {
  title: string;
  /** One line about the section, under the title. */
  description?: ReactNode;
  /** Shown beside the title once the list has loaded. */
  count?: number | null;
  /** The section's action, on the right (a quiet outline button). */
  action?: ReactNode;
  busy?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * A titled group of cards on a settings page: an h2 with a line of context and the section's
 * action, then its cards. Use `SettingsCard` instead when the section is a single list.
 */
export function SettingsSection({
  title,
  description,
  count,
  action,
  busy,
  children,
  className,
}: SettingsSectionProps) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      aria-busy={busy || undefined}
      className={cn("flex flex-col gap-3", className)}
    >
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id={headingId} className="flex items-baseline gap-2 text-heading text-foreground">
            {title}
            {count !== null && count !== undefined ? (
              <span className="font-normal text-muted-foreground text-sm tnum">{count}</span>
            ) : null}
          </h2>
          {description ? <p className="text-pretty text-sm text-text-2">{description}</p> : null}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** The quiet square tile that carries an object's icon at the head of a settings card. */
export function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-11 shrink-0 place-items-center rounded-lg border border-border bg-muted text-text-2",
        className,
      )}
    >
      <Icon className="size-5" strokeWidth={1.5} />
    </span>
  );
}

/**
 * A row of label and value pairs split by hairlines, at the foot of a settings card. Phones show
 * two per row.
 */
export function Facts({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <dl
      className={cn(
        "grid grid-cols-2 border-divider border-t sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none",
        className,
      )}
    >
      {children}
    </dl>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border-divider px-(--card-pad) py-3 not-first:border-l max-sm:nth-[2n+1]:border-l-0 max-sm:nth-[n+3]:border-t">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="truncate font-medium text-foreground text-sm tnum">{children}</dd>
    </div>
  );
}
