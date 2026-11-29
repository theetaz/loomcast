import { LoomcastMark } from "@loomcast/ui/brand";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

const FOOTER_LINK =
  "rounded-xs underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring";

interface PublicFrameProps {
  /** The page's one h1. */
  title: ReactNode;
  /** One line of context under the title. */
  description?: ReactNode;
  /** The card's content: a form or a notice. */
  children: ReactNode;
  /** A quiet line under the card. */
  note?: ReactNode;
}

/**
 * The frame of the public pages outside the signed-in app (sign in, set a password): the
 * Loomcast mark, the title and one calm card centred on the app background, with the legal
 * links at the foot.
 */
export function PublicFrame({ title, description, children, note }: PublicFrameProps) {
  return (
    <div className="flex min-h-svh flex-col bg-app">
      <main className="flex flex-1 flex-col items-center justify-center px-4 py-12">
        <div className="flex w-full max-w-sm flex-col gap-6">
          <div className="flex flex-col items-center gap-4 text-center">
            <LoomcastMark size={40} aria-hidden="true" />
            <div className="flex flex-col gap-1">
              <h1 className="text-balance text-display text-foreground">{title}</h1>
              {description ? (
                <p className="text-pretty text-muted-foreground text-sm">{description}</p>
              ) : null}
            </div>
          </div>
          <div className="rounded-xl bg-card p-(--card-pad) text-card-foreground shadow-card sm:p-6">
            {children}
          </div>
          {note ? (
            <p className="text-pretty text-center text-muted-foreground text-xs">{note}</p>
          ) : null}
        </div>
      </main>
      <footer className="flex justify-center px-4 pb-8">
        <nav aria-label="Legal" className="flex items-center gap-4 text-muted-foreground text-xs">
          <Link to="/privacy" className={FOOTER_LINK}>
            Privacy
          </Link>
          <Link to="/terms" className={FOOTER_LINK}>
            Terms
          </Link>
          <Link to="/data-deletion" className={FOOTER_LINK}>
            Data deletion
          </Link>
        </nav>
      </footer>
    </div>
  );
}
