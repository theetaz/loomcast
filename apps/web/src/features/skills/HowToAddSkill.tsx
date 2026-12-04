import { SKILL_MANIFEST_PATH } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@loomcast/ui/components/dialog";
import { Link } from "@tanstack/react-router";
import { BookOpenIcon } from "lucide-react";
import { CodeBlock } from "@/features/settings/CopyButton";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";

const MANIFEST_EXAMPLE = `{
  "name": "unfolded-explainer-reel",
  "kind": "recipe",
  "description": "Make an Unfolded Science explainer reel end to end.",
  "produces": { "type": "reel", "label": "Explainer reel" },
  "stages": ["research", "script", "voice", "visuals", "render", "checks"],
  "tools": ["cm.say", "cm.sfx", "cm.reel.check"],
  "inputs": ["A machine or mechanism"],
  "samples": [{ "title": "B-2 Spirit script", "path": "samples/b2-voiceover.txt" }]
}`;

/**
 * How a skill gets into the catalogue: written in the Content Machine repository and published
 * from the studio Mac, or, inside a workspace, drafted in the app from a project's analysis.
 */
export function HowToAddSkill({ variant = "outline" }: { variant?: "outline" | "default" }) {
  const workspace = useOptionalWorkspaceParam();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant={variant}>
          <BookOpenIcon aria-hidden="true" />
          How to add a skill
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>How to add a skill</DialogTitle>
          <DialogDescription>
            A skill is a folder of text files in the Content Machine repository. Publish it from the
            studio Mac and it appears here.
          </DialogDescription>
        </DialogHeader>
        <ol className="flex list-decimal flex-col gap-4 pl-5 text-sm text-text-2">
          <li className="flex flex-col gap-1.5">
            <span>See what is there and whether each skill is valid.</span>
            <CodeBlock value="cm skills ls" copyLabel="Copy the list command" />
          </li>
          <li className="flex flex-col gap-1.5">
            <span>Publish one skill.</span>
            <CodeBlock
              value="cm skills sync --only <name> --yes"
              copyLabel="Copy the publish command"
            />
          </li>
          <li className="flex flex-col gap-1.5">
            <span>
              Say what it produces in its <code className="font-mono">{SKILL_MANIFEST_PATH}</code>:
              the output type and label, its stages, tools, inputs and samples.
            </span>
            <CodeBlock value={MANIFEST_EXAMPLE} copyLabel="Copy the example manifest" />
          </li>
        </ol>
        {workspace !== null ? (
          <p className="border-border border-t pt-4 text-sm text-text-2">
            Or draft one in the app: open a project with an analysis and choose{" "}
            <span className="font-medium text-foreground">Create a skill from this analysis</span>.
            An agent writes the files; you review and publish them in{" "}
            <Link
              to="/w/$workspace/studio/skills/drafts"
              params={{ workspace }}
              className="rounded-sm text-foreground underline decoration-border underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              Skills › Drafts
            </Link>
            .
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
