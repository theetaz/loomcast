import type {
  ArchiveRun,
  ArchiveSettings,
  DriveBackupStatus,
  DriveStatus,
  KeptAssetsRequest,
  KeptPage,
  UpdateArchiveSettingsRequest,
} from "@loomcast/contracts";
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useLiveEvent } from "@/lib/live";
import type { PageSize } from "@/lib/page-search";

/** Runs per page unless the address asks for another size. */
export const RUN_PAGE_SIZE: PageSize = 10;

/** Kept items revealed at a time. */
export const KEPT_PAGE_SIZE = 50;

export const archiveKeys = {
  drive: ["drive"] as const,
  driveStatus: ["drive", "status"] as const,
  all: ["archive"] as const,
  settings: ["archive", "settings"] as const,
  preview: ["archive", "preview"] as const,
  storage: ["archive", "storage"] as const,
  runs: ["archive", "runs"] as const,
  runsPage: (page: number, pageSize: number) => ["archive", "runs", page, pageSize] as const,
  kept: ["archive", "kept"] as const,
  backups: ["archive", "backups"] as const,
};

/** How often the backups card asks again while a copy is due. */
export const BACKUPS_POLL_MS = 15_000;

export function driveBackupsQueryOptions() {
  return queryOptions({
    queryKey: archiveKeys.backups,
    queryFn: ({ signal }) => api.request("archive.backups", { signal }),
    refetchInterval: (query) => (query.state.data?.state === "waiting" ? BACKUPS_POLL_MS : false),
  });
}

export function useSetDriveBackups() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => api.request("archive.updateBackups", { body: { enabled } }),
    onSuccess: (status: DriveBackupStatus) => {
      queryClient.setQueryData(archiveKeys.backups, status);
    },
  });
}

export function useCopyBackupsNow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.request("archive.syncBackups"),
    onSuccess: (status: DriveBackupStatus) => {
      queryClient.setQueryData(archiveKeys.backups, status);
      void queryClient.invalidateQueries({ queryKey: archiveKeys.backups });
    },
  });
}

export function driveStatusQueryOptions() {
  return queryOptions({
    queryKey: archiveKeys.driveStatus,
    queryFn: ({ signal }) => api.request("drive.status", { signal }),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function archiveSettingsQueryOptions() {
  return queryOptions({
    queryKey: archiveKeys.settings,
    queryFn: ({ signal }) => api.request("archive.settings", { signal }),
  });
}

export function archivePreviewQueryOptions() {
  return queryOptions({
    queryKey: archiveKeys.preview,
    queryFn: ({ signal }) => api.request("archive.preview", { signal }),
    staleTime: 60_000,
  });
}

export function archiveStorageQueryOptions() {
  return queryOptions({
    queryKey: archiveKeys.storage,
    queryFn: ({ signal }) => api.request("archive.storage", { signal }),
  });
}

export function archiveRunsQueryOptions(page: number, pageSize: number) {
  return queryOptions({
    queryKey: archiveKeys.runsPage(page, pageSize),
    queryFn: ({ signal }) => api.request("archive.runs", { query: { page, pageSize }, signal }),
    staleTime: 0,
  });
}

/** The newest run, to follow a run in progress. */
export function latestRunQueryOptions() {
  return queryOptions({
    queryKey: [...archiveKeys.runs, "latest"] as const,
    queryFn: async ({ signal }) => {
      const page = await api.request("archive.runs", { query: { page: 1, pageSize: 1 }, signal });
      return page.items[0] ?? null;
    },
  });
}

export function keptQueryOptions() {
  return infiniteQueryOptions({
    queryKey: archiveKeys.kept,
    queryFn: ({ pageParam, signal }) =>
      api.request("archive.kept", {
        query: { limit: KEPT_PAGE_SIZE, ...(pageParam ? { cursor: pageParam } : {}) },
        signal,
      }),
    initialPageParam: "",
    getNextPageParam: (last: KeptPage) => last.nextCursor ?? undefined,
  });
}

export function useDisconnectDrive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.request("drive.disconnect"),
    onSuccess: (status: DriveStatus) => {
      queryClient.setQueryData(archiveKeys.driveStatus, status);
      void queryClient.invalidateQueries({ queryKey: archiveKeys.drive });
      void queryClient.invalidateQueries({ queryKey: archiveKeys.all });
    },
  });
}

export function useSaveArchiveSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateArchiveSettingsRequest) =>
      api.request("archive.updateSettings", { body }),
    onSuccess: (settings: ArchiveSettings) => {
      queryClient.setQueryData(archiveKeys.settings, settings);
      void queryClient.invalidateQueries({ queryKey: archiveKeys.preview });
      void queryClient.invalidateQueries({ queryKey: archiveKeys.storage });
      void queryClient.invalidateQueries({ queryKey: archiveKeys.kept });
    },
  });
}

export function useStartRun() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.request("archive.startRun", { body: { mode: "live" } }),
    onSuccess: (run: ArchiveRun) => {
      queryClient.setQueryData([...archiveKeys.runs, "latest"], run);
      void queryClient.invalidateQueries({ queryKey: archiveKeys.runs });
    },
  });
}

export function useArchiveKept() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: KeptAssetsRequest) => api.request("archive.keptArchive", { body }),
    onSuccess: (run: ArchiveRun) => {
      queryClient.setQueryData([...archiveKeys.runs, "latest"], run);
      void queryClient.invalidateQueries({ queryKey: archiveKeys.runs });
    },
  });
}

export function useDeleteKept() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: KeptAssetsRequest) => api.request("archive.keptDelete", { body }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: archiveKeys.all }),
  });
}

/**
 * Follows runs live: `archive.run.updated` replaces the latest run; a finished run refreshes the
 * totals, the lists and the Drive quota. `onFinished` hears each run that ends.
 */
export function useArchiveLive(onFinished?: (run: ArchiveRun) => void) {
  const queryClient = useQueryClient();
  useLiveEvent("archive.run.updated", ({ payload: { run } }) => {
    const latest = queryClient.getQueryData<ArchiveRun | null>([...archiveKeys.runs, "latest"]);
    if (!latest || latest.id === run.id || run.startedAt >= latest.startedAt) {
      queryClient.setQueryData([...archiveKeys.runs, "latest"], run);
    }
    if (run.status !== "running") {
      void queryClient.invalidateQueries({ queryKey: archiveKeys.all });
      void queryClient.invalidateQueries({ queryKey: archiveKeys.driveStatus });
      if (latest?.id === run.id && latest.status === "running") onFinished?.(run);
    }
  });
}

/** Asks for the latest run every few seconds while one is running (the live event's fallback). */
export const RUN_POLL_MS = 5_000;
