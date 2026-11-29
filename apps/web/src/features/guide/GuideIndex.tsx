import { SectionCard } from "@loomcast/ui/components/section-card";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { Page, PageHeader } from "@/components/PageHeader";
import { GUIDE_GROUPS, guidePages } from "./pages";

/** Every guide page, by group. */
export function GuideIndex() {
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title="Guide"
        description="How to use Loomcast, keep the studio agent running, and fix things when they break."
      />
      {GUIDE_GROUPS.map((group) => {
        const pages = guidePages.filter((page) => page.group === group);
        if (pages.length === 0) return null;
        return (
          <SectionCard key={group} title={group} flush>
            <ul>
              {pages.map((page) => (
                <li key={page.slug} className="border-divider border-t">
                  <Link
                    to="/guide/$slug"
                    params={{ slug: page.slug }}
                    className="flex items-center gap-3 px-(--card-pad) py-3.5 outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-medium text-foreground">{page.title}</span>
                      <span className="text-muted-foreground text-sm">{page.summary}</span>
                    </span>
                    <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          </SectionCard>
        );
      })}
    </Page>
  );
}
