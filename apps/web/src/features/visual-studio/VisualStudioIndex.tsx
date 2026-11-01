import { Button } from "@loomcast/ui/components/button";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import { Page, PageHeader } from "@/components/PageHeader";
import { CutStrip } from "./CutStrip";
import { ScenePreview } from "./ScenePreview";
import {
  EXTRA_PAGES,
  type SceneType,
  SOURCE_VIDEO,
  sceneTypes,
  visualStudioMarkdown,
} from "./scenes";

function SceneCard({ scene }: { scene: SceneType }) {
  const [playing, setPlaying] = useState(false);
  return (
    <li>
      <Link
        to="/visual-studio/$slug"
        params={{ slug: scene.slug }}
        onPointerEnter={() => setPlaying(true)}
        onPointerLeave={() => setPlaying(false)}
        onFocus={() => setPlaying(true)}
        onBlur={() => setPlaying(false)}
        className="group flex h-full flex-col gap-2.5 rounded-lg bg-card p-2.5 shadow-card outline-none transition-[box-shadow,transform] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:transition-none [@media(hover:hover)]:hover:shadow-[0_0_0_1px_var(--border),var(--shadow-card)]"
      >
        <ScenePreview scene={scene.number} playing={playing} label={`${scene.title} diagram`} />
        <span className="flex flex-col gap-0.5 px-0.5 pb-0.5">
          <span className="font-mono text-muted-foreground text-small tabular-nums">
            {String(scene.number).padStart(2, "0")}
          </span>
          <span className="font-medium text-foreground leading-snug">{scene.title}</span>
          <span className="text-muted-foreground text-small leading-snug">{scene.useWhen}</span>
        </span>
      </Link>
    </li>
  );
}

/** The scene library: ten scene types, the finished edit and the style overview. */
export function VisualStudioIndex() {
  const hasOverview = visualStudioMarkdown(EXTRA_PAGES.overview.slug) !== undefined;
  const hasFinishedEdit = visualStudioMarkdown(EXTRA_PAGES.finishedEdit.slug) !== undefined;
  return (
    <Page className="max-w-[1240px]">
      <PageHeader
        title="Visual Studio"
        description="Ten scene types for minimal, premium talking-head Reels, studied frame by frame: what is on screen, how it moves and how to build it. Hover a scene to play its diagram."
        actions={
          <>
            {hasOverview ? (
              <Button asChild variant="outline">
                <Link to="/visual-studio/$slug" params={{ slug: EXTRA_PAGES.overview.slug }}>
                  The style
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="ghost">
              <a href={SOURCE_VIDEO} target="_blank" rel="noreferrer">
                Source video
                <ExternalLinkIcon aria-hidden="true" />
              </a>
            </Button>
          </>
        }
      />

      <section aria-labelledby="vs-scene-types" className="flex flex-col gap-2">
        <h2 id="vs-scene-types" className="text-heading text-foreground">
          Scene types
        </h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {sceneTypes.map((scene) => (
            <SceneCard key={scene.slug} scene={scene} />
          ))}
        </ul>
      </section>

      {hasFinishedEdit ? (
        <section
          aria-labelledby="vs-finished-edit"
          className="flex flex-col gap-3 rounded-lg bg-card p-4 shadow-card"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 id="vs-finished-edit" className="text-heading text-foreground">
                {EXTRA_PAGES.finishedEdit.title}
              </h2>
              <p className="text-control text-muted-foreground">
                {EXTRA_PAGES.finishedEdit.summary}
              </p>
            </div>
            <Button asChild variant="outline">
              <Link to="/visual-studio/$slug" params={{ slug: EXTRA_PAGES.finishedEdit.slug }}>
                Open the cut list
                <ArrowRightIcon aria-hidden="true" />
              </Link>
            </Button>
          </div>
          <CutStrip />
        </section>
      ) : null}
    </Page>
  );
}
