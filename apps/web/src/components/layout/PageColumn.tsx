import { cn } from "@loomcast/ui/lib/cn";
import type { ReactNode } from "react";

/**
 * The one content column of the signed-in app. `routes/_app.tsx` renders every page inside it, so
 * this file alone sets how wide pages are (`--content-max`), the page padding (`--page-pad`) and
 * the gap between a page's sections (`--grid-gap`). Pages never set their own width: a form or a
 * column of text that should read narrower limits itself inside the column (`max-w-prose`, say).
 */
export function PageColumn({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-(--content-max) flex-1 flex-col gap-(--grid-gap) px-4 pt-5 pb-10 md:px-(--page-pad) md:pt-(--page-pad)">
      {children}
    </div>
  );
}

/**
 * For a strip that scrolls sideways to the column's edges (a board, say): `outer` cancels the
 * column's side padding, `inner` puts it back inside the scroller so the first item lines up with
 * the page.
 */
export const columnBleed = {
  outer: "-mx-4 md:-mx-(--page-pad)",
  inner: "px-4 md:px-(--page-pad)",
  scrollPadding: "scroll-px-4",
} as const;

/**
 * A page whose whole content is one state (loading, empty, not found, an error): it fills the
 * column's height and centres the state in it.
 */
export function PageState({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-1 flex-col justify-center gap-(--grid-gap)", className)}>
      {children}
    </div>
  );
}
