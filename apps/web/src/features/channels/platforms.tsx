import type { Platform } from "@loomcast/contracts";
import { Avatar, AvatarFallback, AvatarImage } from "@loomcast/ui/components/avatar";
import { cn } from "@loomcast/ui/lib/cn";

// Platform colours mark channels in the sidebar, the calendar and settings. They come from the
// theme (`--lc-channel-*`), and no platform artwork is drawn: a channel shows a coloured dot, a
// lettered tile, or the account's own profile picture with a dot in its platform's colour.

interface PlatformMeta {
  label: string;
  /** Background in the platform's colour, as a full class name so Tailwind finds it. */
  fill: string;
  /** The tile: the platform's colour with readable ink on it. */
  tile: string;
  /** The tile's letters. */
  mark: string;
}

export const PLATFORM_META: Record<Platform, PlatformMeta> = {
  facebook: {
    label: "Facebook",
    fill: "bg-channel-facebook",
    tile: "bg-channel-facebook text-channel-foreground",
    mark: "f",
  },
  instagram: {
    label: "Instagram",
    fill: "bg-channel-instagram",
    tile: "bg-channel-instagram text-channel-foreground",
    mark: "IG",
  },
  threads: {
    label: "Threads",
    fill: "bg-channel-threads",
    tile: "bg-channel-threads text-channel-foreground",
    mark: "@",
  },
  x: { label: "X", fill: "bg-channel-x", tile: "bg-channel-x text-channel-foreground", mark: "X" },
};

/** The platforms in the order the product lists them; X last, behind its feature flag. */
export const PLATFORM_ORDER: readonly Platform[] = ["facebook", "instagram", "threads", "x"];

/** Channels by platform in the product's order, then by name. */
export function sortChannels<
  T extends { platform: Platform; displayName: string; createdAt: string },
>(channels: readonly T[]): T[] {
  return [...channels].sort(
    (a, b) =>
      PLATFORM_ORDER.indexOf(a.platform) - PLATFORM_ORDER.indexOf(b.platform) ||
      a.displayName.localeCompare(b.displayName) ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

export function platformLabel(platform: Platform): string {
  return PLATFORM_META[platform]?.label ?? platform;
}

/** "Display name (Platform)", for accessible names and lists that mix channels. */
export function channelLabel(channel: { displayName: string; platform: Platform }): string {
  return `${channel.displayName} (${platformLabel(channel.platform)})`;
}

export function PlatformDot({ platform, className }: { platform: Platform; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2 shrink-0 rounded-full",
        PLATFORM_META[platform]?.fill ?? "bg-status-gray",
        className,
      )}
    />
  );
}

/** A lettered tile in the platform's colour. Decorative: the row names the platform. */
export function PlatformTile({ platform, className }: { platform: Platform; className?: string }) {
  const meta = PLATFORM_META[platform];
  return (
    <span
      aria-hidden="true"
      data-platform={platform}
      className={cn(
        "flex size-7 shrink-0 select-none items-center justify-center rounded-logo font-semibold text-xs leading-none tracking-tight",
        meta?.tile ?? "bg-accent text-text-2",
        className,
      )}
    >
      {meta?.mark ?? platform.slice(0, 2)}
    </span>
  );
}

/**
 * The account's profile picture, served by the API, with a dot in its platform's colour; the
 * lettered tile while it loads, when it fails, or when the account has none. Decorative: the row
 * names the account.
 */
export function ChannelPicture({
  platform,
  pictureUrl,
  className,
}: {
  platform: Platform;
  pictureUrl?: string | null | undefined;
  className?: string;
}) {
  if (!pictureUrl) {
    return <PlatformTile platform={platform} className={className} />;
  }
  return (
    <span
      aria-hidden="true"
      data-platform={platform}
      className={cn("relative flex size-7 shrink-0", className)}
    >
      <Avatar className="size-full rounded-md after:rounded-md">
        <AvatarImage src={pictureUrl} alt="" className="rounded-md" />
        <AvatarFallback className="rounded-md bg-transparent">
          <PlatformTile platform={platform} className="size-full" />
        </AvatarFallback>
      </Avatar>
      <PlatformDot
        platform={platform}
        className="absolute -right-0.5 -bottom-0.5 size-2.5 ring-2 ring-card"
      />
    </span>
  );
}
