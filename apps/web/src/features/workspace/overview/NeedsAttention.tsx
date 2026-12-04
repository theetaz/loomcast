import type { Workspace } from "@loomcast/contracts";
import { Badge } from "@loomcast/ui/components/badge";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Link, type LinkProps } from "@tanstack/react-router";
import {
  CalendarX2Icon,
  CheckIcon,
  ChevronRightIcon,
  EyeIcon,
  FactoryIcon,
  KeyRoundIcon,
  LaptopIcon,
  Link2Icon,
  type LucideIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { AttentionEntry, AttentionKind, AttentionTarget } from "./attention";
import { PostThumb } from "./PostThumb";

const ICONS: Record<AttentionKind, LucideIcon> = {
  approvals: EyeIcon,
  missed: CalendarX2Icon,
  "failed-posts": TriangleAlertIcon,
  reconnect: KeyRoundIcon,
  "no-channel": Link2Icon,
  studio: LaptopIcon,
  production: FactoryIcon,
};

function targetLink(target: AttentionTarget, workspace: string): LinkProps {
  const params = { workspace };
  switch (target) {
    case "review":
      return { to: "/w/$workspace/review", params };
    case "missed":
      return { to: "/w/$workspace/review", params, search: { tab: "missed" } };
    case "calendar":
      return { to: "/w/$workspace/calendar", params };
    case "channels":
      return { to: "/w/$workspace/settings/channels", params };
    case "production":
      return { to: "/w/$workspace/production", params };
    case "devices":
      return { to: "/settings/devices" };
  }
}

/**
 * What needs a person, most urgent first, each entry linking to where it is dealt with. Says so
 * plainly when nothing does.
 */
export function NeedsAttention({
  workspace,
  entries,
  pending,
}: {
  workspace: Workspace;
  entries: readonly AttentionEntry[];
  pending: boolean;
}) {
  return (
    <SectionCard
      title="Needs attention"
      flush
      action={
        entries.length > 0 ? (
          <Badge variant="secondary" className="tnum">
            {entries.length}
          </Badge>
        ) : null
      }
    >
      {pending ? (
        <AttentionSkeleton />
      ) : entries.length === 0 ? (
        <p className="flex items-center gap-3 px-(--card-pad) pb-(--card-pad) text-sm text-text-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground">
            <CheckIcon aria-hidden="true" className="size-4" />
          </span>
          Nothing needs you right now.
        </p>
      ) : (
        <ul aria-label="Needs attention" className="flex flex-col px-2 pb-2">
          {entries.map((entry) => (
            <li key={entry.id}>
              <AttentionRow entry={entry} workspace={workspace.slug} />
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function AttentionRow({ entry, workspace }: { entry: AttentionEntry; workspace: string }) {
  const Icon = ICONS[entry.kind];
  return (
    <Link
      {...targetLink(entry.target, workspace)}
      className="flex w-full items-start gap-3 rounded-lg p-3 text-left outline-none transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="relative flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-text-2">
        <Icon aria-hidden="true" className="size-4" />
        {entry.tone ? (
          <StatusDot
            tone={entry.tone}
            className="absolute -top-0.5 -right-0.5 size-2 ring-2 ring-card"
          />
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium text-foreground leading-snug">{entry.title}</span>
        <span className="line-clamp-3 text-sm text-text-2 leading-snug">{entry.text}</span>
        {entry.thumbs && entry.thumbs.length > 0 ? (
          <span className="mt-2 flex flex-wrap gap-1">
            {entry.thumbs.map((thumb) => (
              <PostThumb
                key={thumb.itemId}
                preview={thumb.preview}
                format={thumb.format}
                className="w-8 rounded-sm [&_svg]:size-3.5"
              />
            ))}
          </span>
        ) : null}
      </span>
      <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 self-center text-text-4" />
    </Link>
  );
}

const SKELETON_KEYS = ["a", "b", "c"] as const;

/** Rows built like `AttentionRow`: the same padding, icon box and line heights, with no gap. */
function AttentionSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col px-2 pb-2">
      {SKELETON_KEYS.map((key) => (
        <div key={key} className="flex items-start gap-3 p-3">
          <Skeleton className="size-8 shrink-0 rounded-md" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex h-[1lh] items-center leading-snug">
              <Skeleton className="h-3.5 w-40" />
            </div>
            <div className="flex h-[1lh] items-center text-sm leading-snug">
              <Skeleton className="h-3 w-full" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
