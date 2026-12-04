import {
  type List,
  SKILL_NAME_RE,
  type SkillCatalogEntry,
  type SkillFile,
  type SkillUsageItem,
  type SkillVersionSummary,
} from "@loomcast/contracts";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { api, isApiError } from "@/lib/api";
import { useLiveEvent } from "@/lib/live";

/**
 * Skills catalogue query keys. `["skills", "list"]` is shared with the format editor's recipe
 * picker, so both read one cache.
 */
export const skillKeys = {
  all: ["skills"] as const,
  list: ["skills", "list"] as const,
  catalogue: (workspaceId: string | null) => ["skills", "list", workspaceId ?? "all"] as const,
  usageAll: ["skills", "usage"] as const,
  usage: (name: string) => ["skills", "usage", name] as const,
  detail: (name: string, version: number | undefined) =>
    ["skills", "detail", name, version ?? "latest"] as const,
  versions: (name: string) => ["skills", "versions", name] as const,
  samples: (name: string, workspaceId: string | null) =>
    ["skills", "samples", name, workspaceId ?? "all"] as const,
  workspace: (workspaceId: string) => ["skills", "workspace", workspaceId] as const,
};

/** Whether a name reported in progress can be a registry skill, and so has a catalogue page. */
export function isSkillName(name: string): boolean {
  return SKILL_NAME_RE.test(name);
}

/**
 * The Skills catalogue: every skill with what its manifest declares and its derived scope; with a
 * workspace, also that workspace's usage and sample strips.
 */
export function skillCatalogQueryOptions(workspaceId: string | null) {
  return queryOptions({
    queryKey: skillKeys.catalogue(workspaceId),
    queryFn: ({ signal }) =>
      api.request("skills.list", { query: workspaceId ? { workspaceId } : {}, signal }),
    select: (list: List<SkillCatalogEntry>) => list.items,
  });
}

/** One version with its files; null when the skill is not in the registry (404). */
export function skillDetailQueryOptions(name: string, version?: number) {
  return queryOptions({
    queryKey: skillKeys.detail(name, version),
    queryFn: async ({ signal }) => {
      try {
        return await api.request("skills.get", {
          params: { name },
          query: version === undefined ? {} : { version },
          signal,
        });
      } catch (error) {
        if (isApiError(error) && error.status === 404) return null;
        throw error;
      }
    },
  });
}

export function skillVersionsQueryOptions(name: string) {
  return queryOptions({
    queryKey: skillKeys.versions(name),
    queryFn: async ({ signal }) => {
      try {
        return (await api.request("skills.versions", { params: { name }, signal })).items;
      } catch (error) {
        if (isApiError(error) && error.status === 404) return [] as SkillVersionSummary[];
        throw error;
      }
    },
  });
}

/** The items a skill produced (of one workspace, or every one) and the samples it declares. */
export function skillSamplesQueryOptions(name: string, workspaceId: string | null) {
  return queryOptions({
    queryKey: skillKeys.samples(name, workspaceId),
    queryFn: ({ signal }) =>
      api.request("skills.samples", {
        params: { name },
        query: workspaceId ? { workspaceId } : {},
        signal,
      }),
  });
}

export function skillUsageQueryOptions(name: string) {
  return queryOptions({
    queryKey: skillKeys.usage(name),
    queryFn: ({ signal }) => api.request("skills.usage", { params: { name }, signal }),
    select: (list: List<SkillUsageItem>) => list.items,
  });
}

export function workspaceSkillsQueryOptions(workspaceId: string) {
  return queryOptions({
    queryKey: skillKeys.workspace(workspaceId),
    queryFn: ({ signal }) => api.request("skills.workspace", { params: { workspaceId }, signal }),
  });
}

/** `SKILL.md` first, then `skill.json`, then the rest by path. */
export function sortSkillFiles(files: readonly SkillFile[]): SkillFile[] {
  const rank = (path: string) => (path === "SKILL.md" ? 0 : path === "skill.json" ? 1 : 2);
  return [...files].sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
}

/** Whether a skill file reads as markdown. */
export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** A new version can change the catalogue, its usage and every open skill page. */
export function useSkillsLive() {
  const queryClient = useQueryClient();
  useLiveEvent("skill.published", () => {
    void queryClient.invalidateQueries({ queryKey: skillKeys.all });
  });
  useLiveEvent("content.progress.updated", () => {
    void queryClient.invalidateQueries({ queryKey: skillKeys.usageAll });
    void queryClient.invalidateQueries({ queryKey: ["skills", "workspace"] });
  });
}
