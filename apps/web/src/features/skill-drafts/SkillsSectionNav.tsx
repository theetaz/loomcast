import { isLiveSkillDraftStatus } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { skillDraftsQueryOptions } from "./queries";

const linkClass =
  "relative inline-flex h-(--control-h) items-center rounded-sm px-2.5 font-medium text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:text-foreground aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-0.5 aria-[current=page]:after:bg-foreground aria-[current=page]:after:content-['']";

/**
 * The two places of a workspace's skills, as links on a hairline: the published catalogue and the
 * drafts made in the app. Drafts carries the count of drafts still open (drafting, ready or
 * failed); its slot is kept while the count loads so nothing moves.
 */
export function SkillsSectionNav({ workspace }: { workspace: { id: string; slug: string } }) {
  const drafts = useQuery(skillDraftsQueryOptions(workspace.id, null));
  const open = drafts.data?.filter((draft) => isLiveSkillDraftStatus(draft.status)).length;
  return (
    <nav aria-label="Skills sections" className="border-border border-b">
      <ul className="flex gap-1">
        <li>
          <Link
            to="/w/$workspace/studio/skills"
            params={{ workspace: workspace.slug }}
            activeOptions={{ exact: true, includeSearch: false }}
            className={linkClass}
          >
            Catalogue
          </Link>
        </li>
        <li>
          <Link
            to="/w/$workspace/studio/skills/drafts"
            params={{ workspace: workspace.slug }}
            activeOptions={{ includeSearch: false }}
            aria-label={open ? `Drafts, ${open} open` : undefined}
            className={linkClass}
          >
            Drafts
            <span
              data-count=""
              className={cn(
                "ml-1.5 min-w-[1ch] text-muted-foreground text-xs tabular-nums",
                !open && "invisible",
              )}
            >
              {open ?? 0}
            </span>
          </Link>
        </li>
      </ul>
    </nav>
  );
}
