import { SectionCard } from "@loomcast/ui/components/section-card";
import type { ReactNode } from "react";

/** The frame every series card uses: a section card with a title and an optional action. */
export function SeriesCardFrame({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <SectionCard title={title} action={action} contentClassName="flex flex-col gap-3">
      {children}
    </SectionCard>
  );
}
