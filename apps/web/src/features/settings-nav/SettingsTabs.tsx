import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@loomcast/ui/components/tabs";
import type { ReactNode } from "react";

export interface SettingsTab {
  value: string;
  label: string;
}

export interface SettingsTabsProps {
  /** Names the tab list for assistive technology. */
  label: string;
  tabs: readonly SettingsTab[];
  /** The open section; a value outside `tabs` leaves every tab inactive. */
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
}

/**
 * The sections of a settings page as underlined tabs on a hairline, above the open section. The
 * row scrolls sideways on phones rather than wrapping.
 */
export function SettingsTabs({ label, tabs, value, onValueChange, children }: SettingsTabsProps) {
  return (
    <Tabs value={value} onValueChange={onValueChange} className="gap-(--grid-gap)">
      <ScrollArea orientation="horizontal" className="max-w-full shrink-0 border-border border-b">
        <TabsList variant="line" aria-label={label} className="justify-start pb-1">
          {tabs.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value} className="flex-none">
              {tab.label}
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
