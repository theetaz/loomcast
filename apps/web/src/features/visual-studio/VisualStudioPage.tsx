import { Button } from "@loomcast/ui/components/button";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon, ArrowRightIcon, ClapperboardIcon, PlayIcon } from "lucide-react";
import { useMemo } from "react";
import { EmptyState } from "@/components/EmptyState";
import { Page, PageHeader } from "@/components/PageHeader";
import { GuideMarkdown } from "@/features/guide/GuideMarkdown";
import { guideBody, headingId } from "@/features/guide/pages";
import { useTitle } from "@/lib/use-title";
import { CutStrip } from "./CutStrip";
import { ScenePreview } from "./ScenePreview";
import {
  clockOf,
  EXTRA_PAGES,
  sceneType,
  sceneTypes,
  sourceAt,
  visualStudioMarkdown,
} from "./scenes";

/** The page's `## ` headings, for the "On this page" list. Fenced code is skipped. */
function sectionsOf(markdown: string): { id: string; title: string }[] {
  const sections: { id: string; title: string }[] = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) inFence = !inFence;
    const match = !inFence && /^##\s+(.+)$/.exec(line);
    if (match && match[1] !== undefined) {
      const title = match[1].replace(/`/g, "").trim();
      sections.push({ id: headingId(title), title });
    }
  }
  return sections;
}

interface PageInfo {
  title: string;
  description: string;
  eyebrow: string;
  watchAt?: number;
}

function infoOf(slug: string): PageInfo | undefined {
  const scene = sceneType(slug);
  if (scene) {
    return {
      title: scene.title,
      description: scene.useWhen,
      eyebrow: `Scene type ${String(scene.number).padStart(2, "0")}`,
      watchAt: scene.watchAt,
    };
  }
  if (slug === EXTRA_PAGES.overview.slug) {
    return {
      title: EXTRA_PAGES.overview.title,
      description: EXTRA_PAGES.overview.summary,
      eyebrow: "Overview",
    };
  }
  if (slug === EXTRA_PAGES.finishedEdit.slug) {
    return {
      title: EXTRA_PAGES.finishedEdit.title,
      description: EXTRA_PAGES.finishedEdit.summary,
      eyebrow: "Worked example",
      watchAt: EXTRA_PAGES.finishedEdit.watchAt,
    };
  }
  return undefined;
}

/** One page of the Visual Studio: a scene type, the style overview or the finished edit. */
export function VisualStudioPage({ slug }: { slug: string }) {
  const info = infoOf(slug);
  const markdown = visualStudioMarkdown(slug);
  useTitle(info ? `${info.title} · Visual Studio` : "Visual Studio");
  const body = useMemo(() => (markdown ? guideBody(markdown) : ""), [markdown]);
  const sections = useMemo(() => sectionsOf(body), [body]);

  if (!info || markdown === undefined) {
    return (
      <Page>
        <EmptyState
          icon={ClapperboardIcon}
          title="No such scene"
          description="The page may have been renamed. The Visual Studio lists every scene type."
          action={
            <Button asChild variant="outline">
              <Link to="/visual-studio">All scene types</Link>
            </Button>
          }
        />
      </Page>
    );
  }

  const scene = sceneType(slug);
  const index = scene ? sceneTypes.indexOf(scene) : -1;
  const previous = index > 0 ? sceneTypes[index - 1] : undefined;
  const next = index >= 0 ? sceneTypes[index + 1] : undefined;

  return (
    <Page className="max-w-[1240px]">
      <div className="flex flex-col gap-1">
        <p className="font-mono text-muted-foreground text-small">{info.eyebrow}</p>
        <PageHeader
          title={info.title}
          description={info.description}
          actions={
            info.watchAt !== undefined ? (
              <Button asChild variant="outline">
                <a href={sourceAt(info.watchAt)} target="_blank" rel="noreferrer">
                  <PlayIcon aria-hidden="true" />
                  Watch from {clockOf(info.watchAt)}
                </a>
              </Button>
            ) : undefined
          }
        />
      </div>

      {slug === EXTRA_PAGES.finishedEdit.slug ? <CutStrip /> : null}

      <div className="flex items-start gap-10">
        {scene ? (
          <aside className="sticky top-16 hidden w-56 shrink-0 flex-col gap-3 lg:flex">
            <ScenePreview scene={scene.number} playing label={`${scene.title} diagram`} />
            <p className="text-muted-foreground text-small">
              A diagram of the scene in Loomcast colours: layout, type and motion, not a frame of
              the source.
            </p>
          </aside>
        ) : null}
        <article className="min-w-0 max-w-[820px] flex-1">
          {scene ? (
            <div className="mx-auto mb-6 w-44 lg:hidden">
              <ScenePreview scene={scene.number} playing label={`${scene.title} diagram`} />
            </div>
          ) : null}
          <GuideMarkdown markdown={body} />
          <nav
            aria-label="More scene types"
            className="mt-10 flex flex-wrap justify-between gap-3 border-divider border-t pt-5"
          >
            {previous ? (
              <Button asChild variant="ghost">
                <Link to="/visual-studio/$slug" params={{ slug: previous.slug }}>
                  <ArrowLeftIcon aria-hidden="true" />
                  {previous.title}
                </Link>
              </Button>
            ) : (
              <Button asChild variant="ghost">
                <Link to="/visual-studio">
                  <ArrowLeftIcon aria-hidden="true" />
                  All scene types
                </Link>
              </Button>
            )}
            {next ? (
              <Button asChild variant="ghost">
                <Link to="/visual-studio/$slug" params={{ slug: next.slug }}>
                  {next.title}
                  <ArrowRightIcon aria-hidden="true" />
                </Link>
              </Button>
            ) : null}
          </nav>
        </article>
        {sections.length > 1 ? (
          <nav
            aria-label="On this page"
            className="sticky top-16 hidden w-48 shrink-0 flex-col gap-1.5 xl:flex"
          >
            <p className="font-medium text-control text-foreground">On this page</p>
            {sections.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="rounded-sm text-control text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {section.title}
              </a>
            ))}
          </nav>
        ) : null}
      </div>
    </Page>
  );
}
