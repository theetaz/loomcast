import type { Platform } from "@loomcast/contracts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Toggle } from "@loomcast/ui/components/toggle";
import { LayoutTemplateIcon, ScanIcon } from "lucide-react";
import { useCallback, useState } from "react";
import type { OverlayLayers } from "./PlatformOverlay";
import { PREVIEW_IDS, type PreviewChoice, SPECS } from "./platform-specs";

/** Where the preview choice is kept, per browser: another video opens with it. */
export const PREVIEW_PLATFORM_KEY = "loomcast.preview.platform";

const CHOICES: readonly PreviewChoice[] = ["clean", ...PREVIEW_IDS];

export function readPreviewChoice(): PreviewChoice {
  try {
    const stored = window.localStorage.getItem(PREVIEW_PLATFORM_KEY);
    return (CHOICES as readonly (string | null)[]).includes(stored)
      ? (stored as PreviewChoice)
      : "clean";
  } catch {
    return "clean";
  }
}

/** The preview on show and its two layers. Choosing a preview turns both layers on. */
export function usePreviewChoice() {
  const [choice, setChoice] = useState<PreviewChoice>(readPreviewChoice);
  const [layers, setLayers] = useState<OverlayLayers>({ chrome: true, safe: true });
  const choose = useCallback((next: PreviewChoice) => {
    setChoice(next);
    setLayers({ chrome: true, safe: true });
    try {
      window.localStorage.setItem(PREVIEW_PLATFORM_KEY, next);
    } catch {
      // Storage can be full or blocked; the choice still holds for this visit.
    }
  }, []);
  return { choice, choose, layers, setLayers };
}

/** The option's text: the app, "scheduled" when the video has a post there, "preview only". */
export function choiceLabel(choice: PreviewChoice, scheduled: readonly Platform[] = []): string {
  if (choice === "clean") return "Clean";
  const spec = SPECS[choice];
  if (spec.id === "all") return spec.label;
  if (!spec.publishes) return `${spec.label} · preview only`;
  return scheduled.includes(spec.publishes) ? `${spec.label} · scheduled` : spec.label;
}

/**
 * `Preview [Instagram Reels ▾] [Interface] [Safe area]`: which app's look to draw over the
 * video, and its two layers. Clean has no layers; All platforms has only the safe area.
 */
export function PreviewSwitcher({
  choice,
  layers,
  scheduled,
  onChoose,
  onLayers,
}: {
  choice: PreviewChoice;
  layers: OverlayLayers;
  /** Platforms the video has an open post on. */
  scheduled?: readonly Platform[];
  onChoose: (choice: PreviewChoice) => void;
  onLayers: (layers: OverlayLayers) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span aria-hidden="true" className="text-small text-muted-foreground">
        Preview
      </span>
      <Select value={choice} onValueChange={(value) => onChoose(value as PreviewChoice)}>
        <SelectTrigger size="sm" aria-label="Platform preview" className="min-w-0 max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CHOICES.map((value) => (
            <SelectItem key={value} value={value}>
              {choiceLabel(value, scheduled)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {choice !== "clean" ? (
        <div className="flex items-center gap-1">
          {choice !== "all" ? (
            <Toggle
              size="sm"
              variant="outline"
              pressed={layers.chrome}
              onPressedChange={(chrome) => onLayers({ ...layers, chrome })}
            >
              <LayoutTemplateIcon aria-hidden="true" />
              Interface
            </Toggle>
          ) : null}
          <Toggle
            size="sm"
            variant="outline"
            pressed={layers.safe}
            onPressedChange={(safe) => onLayers({ ...layers, safe })}
          >
            <ScanIcon aria-hidden="true" />
            Safe area
          </Toggle>
        </div>
      ) : null}
    </div>
  );
}
