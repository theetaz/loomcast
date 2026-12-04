import type { Me } from "@loomcast/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const mutationKey = ["auth", "clocks"] as const;

/** What a save toasts about when it succeeds: an add or a remove. A reorder says nothing. */
export interface ClockChange {
  timeZones: string[];
  toast?: { title: string; description: string };
}

/** The signed-in user's saved zones, `[]` for a user cached before the field existed. */
export function clockZonesOf(me: Me): string[] {
  return me.clockTimeZones ?? [];
}

/**
 * Saves the user's clock time zones. The top bar, the list and the map update at once; a failed
 * save puts the previous list back and says why. Each change sends the whole list, so quick
 * edits in a row land in order and the last one wins.
 */
export function useSetClockZones() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey,
    mutationFn: ({ timeZones }: ClockChange) =>
      api.request("auth.updateClocks", { body: { timeZones } }),
    onMutate: async ({ timeZones }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.me });
      const previous = queryClient.getQueryData<Me>(queryKeys.me);
      if (previous) {
        queryClient.setQueryData<Me>(queryKeys.me, { ...previous, clockTimeZones: timeZones });
      }
      return { previous };
    },
    onSuccess: (me, change) => {
      if (queryClient.isMutating({ mutationKey }) <= 1) queryClient.setQueryData(queryKeys.me, me);
      if (change.toast)
        toast.success(change.toast.title, { description: change.toast.description });
    },
    onError: (error, _change, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.me, context.previous);
      toast.error("Couldn't save your clocks", { description: errorMessage(error) });
    },
  });
}
