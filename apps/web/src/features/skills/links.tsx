import { cn } from "@loomcast/ui/lib/cn";
import { Link } from "@tanstack/react-router";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";
import { isSkillName } from "./queries";

/**
 * The catalogue id of a tool a producer reported by name: its words joined by dots, so `cm say`
 * is `cm.say` and `Blender` is `blender`.
 */
export function toolIdFromName(name: string): string {
  return name
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, ""))
    .filter(Boolean)
    .join(".");
}

/** The id of a tool's row in the Tools catalogue, which steps link to: `tool-cm.say`. */
export function toolAnchor(name: string): string {
  return `tool-${toolIdFromName(name)}`;
}

const linkClass =
  "rounded-sm underline decoration-border underline-offset-2 outline-none transition-colors hover:text-foreground hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring";

/**
 * A link to a skill's page: in the open workspace's Studio, or the app-wide catalogue outside
 * one. `search` carries a version or file.
 */
export function SkillLink({
  name,
  search,
  children,
  ...anchor
}: {
  name: string;
  search?: { version?: number; file?: string };
  children: ReactNode;
} & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "children">) {
  const workspace = useOptionalWorkspaceParam();
  return workspace !== null ? (
    <Link
      to="/w/$workspace/studio/skills/$name"
      params={{ workspace, name }}
      search={search ?? {}}
      {...anchor}
    >
      {children}
    </Link>
  ) : (
    <Link to="/skills/$name" params={{ name }} search={search ?? {}} {...anchor}>
      {children}
    </Link>
  );
}

/** A skill name, linked to its catalogue page when it can be a registry skill. */
export function SkillName({ name, className }: { name: string; className?: string }) {
  const base = cn("font-mono text-sm text-foreground", className);
  if (!isSkillName(name)) {
    return <span className={base}>{name}</span>;
  }
  return (
    <SkillLink name={name} className={cn(base, linkClass)}>
      {name}
    </SkillLink>
  );
}

/** A tool name, linked to its row in the workspace's Tools catalogue. */
export function ToolName({
  name,
  workspace,
  className,
}: {
  name: string;
  workspace: string;
  className?: string;
}) {
  return (
    <Link
      to="/w/$workspace/studio/tools"
      params={{ workspace }}
      hash={toolAnchor(name)}
      className={cn("font-mono text-sm text-foreground", linkClass, className)}
    >
      {name}
    </Link>
  );
}
