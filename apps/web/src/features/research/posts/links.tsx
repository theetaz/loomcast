import { Link, useRouter } from "@tanstack/react-router";
import type { ComponentProps } from "react";

// Addresses inside Research. Pages, Activity and the Landscape belong to the research shell; they
// are linked by path so the posts screens do not depend on how those routes are built.

const base = (workspace: string) => `/w/${encodeURIComponent(workspace)}/research`;

export function researchPostsHref(workspace: string): string {
  return `${base(workspace)}/posts`;
}

export function researchPostHref(workspace: string, videoId: string): string {
  return `${base(workspace)}/posts/${encodeURIComponent(videoId)}`;
}

export function researchPageHref(workspace: string, accountId: string): string {
  return `${base(workspace)}/pages/${encodeURIComponent(accountId)}`;
}

export function researchPagesHref(workspace: string): string {
  return `${base(workspace)}/pages`;
}

export function researchActivityHref(workspace: string): string {
  return `${base(workspace)}/activity`;
}

/** Research > Ideas, or one day's ideas (`YYYY-MM-DD`). */
export function researchIdeasHref(workspace: string, day?: string): string {
  return day ? `${base(workspace)}?day=${encodeURIComponent(day)}` : base(workspace);
}

/** A router link to an address built as a string (with its search and hash). */
export function PathLink({ href, ...props }: { href: string } & Omit<ComponentProps<"a">, "href">) {
  const router = useRouter();
  const url = new URL(href, "http://loomcast.invalid");
  return (
    <Link
      {...props}
      to={url.pathname}
      search={router.options.parseSearch(url.search)}
      hash={url.hash.slice(1) || undefined}
    />
  );
}
