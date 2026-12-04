import { useCallback, useState } from "react";

export const REVIEW_VIEWS = ["table", "grid"] as const;
export type ReviewView = (typeof REVIEW_VIEWS)[number];

/** Where the table or grid choice is kept, per browser. */
export const REVIEW_VIEW_KEY = "loomcast.review.view";

export function readReviewView(): ReviewView {
  try {
    const stored = window.localStorage.getItem(REVIEW_VIEW_KEY);
    return (REVIEW_VIEWS as readonly (string | null)[]).includes(stored)
      ? (stored as ReviewView)
      : "table";
  } catch {
    return "table";
  }
}

/** The Review page's table or grid view, remembered across visits. */
export function useReviewView(): [ReviewView, (view: ReviewView) => void] {
  const [view, setView] = useState<ReviewView>(readReviewView);
  const change = useCallback((next: ReviewView) => {
    setView(next);
    try {
      window.localStorage.setItem(REVIEW_VIEW_KEY, next);
    } catch {
      // Storage can be full or blocked; the choice still holds for this visit.
    }
  }, []);
  return [view, change];
}
