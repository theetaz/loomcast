import { cn } from "@loomcast/ui/lib/cn";
import { GlobeIcon } from "lucide-react";
import { flagEmoji, zoneCountry } from "./model";

let drawsFlagsAsLetters: boolean | undefined;

/**
 * Windows has no flag emoji in Chromium-based browsers and draws the two letters instead, so
 * there the country code is shown as a tag on purpose.
 */
function flagsAsLetters(): boolean {
  if (drawsFlagsAsLetters === undefined) {
    const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
    drawsFlagsAsLetters = /Windows/.test(agent) && !/Firefox/.test(agent);
  }
  return drawsFlagsAsLetters;
}

/** Forgets the user-agent check, for tests that switch it. */
export function resetFlagDetection() {
  drawsFlagsAsLetters = undefined;
}

/**
 * A zone's country flag, a globe for zones without a country (UTC, `Etc/*`). Decorative: the
 * country is always given in words nearby.
 */
export function Flag({ zone, className }: { zone: string; className?: string }) {
  const country = zoneCountry(zone);
  if (!country) {
    return (
      <span
        aria-hidden="true"
        data-flag="none"
        className={cn("inline-flex w-[1.25em] shrink-0 justify-center", className)}
      >
        <GlobeIcon className="size-[1em] text-muted-foreground" />
      </span>
    );
  }
  if (flagsAsLetters()) {
    return (
      <span
        aria-hidden="true"
        data-flag={country}
        className={cn(
          "inline-flex h-4 min-w-5 shrink-0 items-center justify-center rounded-sm bg-muted px-1 font-medium text-2xs text-text-2 uppercase",
          className,
        )}
      >
        {country}
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      data-flag={country}
      className={cn(
        "inline-block w-[1.25em] shrink-0 text-center text-[1.1em] leading-none",
        className,
      )}
    >
      {flagEmoji(country)}
    </span>
  );
}
