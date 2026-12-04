import type { ReactNode } from "react";

/** A crumb is a label, or a render function for labels that need data, such as a workspace name. */
export type Breadcrumb = string | ((params: Record<string, string>) => ReactNode);

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    breadcrumb?: Breadcrumb;
    /**
     * This page's parents in the trail come from where the user arrived: the `from` search param
     * and `originHref` in the history state (see `app/nav/origin.ts`).
     */
    originCrumbs?: boolean;
  }

  interface HistoryState {
    /** The exact address a detail page was opened from, so its trail leads back to it. */
    originHref?: string;
  }
}
