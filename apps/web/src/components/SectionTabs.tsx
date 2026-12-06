import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@loomcast/ui/components/tabs";
import { cn } from "@loomcast/ui/lib/cn";
import type { ReactNode } from "react";

export interface SectionTab {
  value: string;
  label: string;
  /**
   * Shown after the label when above 0. `null` while the count is still loading: the tab keeps a
   * one-digit slot for it, so the tabs after it don't move when it arrives.
   */
  count?: number | null;
  /** Colours the count: a number that needs attention. */
  countTone?: "destructive";
}

export interface SectionTabsProps {
  /** Names the tab list for assistive technology. */
  label: string;
  tabs: readonly SectionTab[];
  /** The open section; a value outside `tabs` leaves every tab inactive. */
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  /** Classes for the tabs' root, such as `flex-1` to fill a column. */
  className?: string;
}

/**
 * The sections of a page as underlined tabs on a hairline, above the open section. A tab may carry
 * a count, read as part of its name ("To review, 6"). The row scrolls sideways on phones rather
 * than wrapping.
 */
export function SectionTabs({
  label,
  tabs,
  value,
  onValueChange,
  children,
  className,
}: SectionTabsProps) {
  return (
    <Tabs value={value} onValueChange={onValueChange} className={cn("gap-(--grid-gap)", className)}>
      <ScrollArea orientation="horizontal" className="max-w-full shrink-0 border-border border-b">
        <TabsList variant="line" aria-label={label} className="justify-start pb-1">
          {tabs.map((tab) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className="flex-none"
              // The count is part of the name ("To review, 6"), separated as speech needs it.
              aria-label={tab.count ? `${tab.label}, ${tab.count}` : undefined}
            >
              {tab.label}
              {tab.count ? (
                <span
                  data-count=""
                  className={cn(
                    "ml-1.5 text-xs tabular-nums",
                    tab.countTone === "destructive" ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {tab.count}
                </span>
              ) : tab.count === null ? (
                <span data-count-pending="" aria-hidden="true" className="invisible ml-1.5 text-xs">
                  0
                </span>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </ScrollArea>
      <TabsContent value={value} className="flex flex-col gap-(--grid-gap)">
        {children}
      </TabsContent>
    </Tabs>
  );
}
