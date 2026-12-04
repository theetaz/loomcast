import { IdSchema } from "@loomcast/contracts";
import type { QueryClient } from "@tanstack/react-query";
import type { ParsedLocation } from "@tanstack/react-router";
import { legacyCompetitorQueryOptions } from "../queries";

// Competitors became research pages (spec 5a). Their old addresses redirect: the list to Pages,
// a competitor to the page it became, a scan to that page with the scan open beside it.

/** `?…#…` of the old address, kept on the new one. */
function tail(
  location: Pick<ParsedLocation, "searchStr" | "hash">,
  extra?: Record<string, string>,
) {
  const params = new URLSearchParams(location.searchStr);
  for (const [key, value] of Object.entries(extra ?? {})) params.set(key, value);
  const query = params.toString();
  return `${query ? `?${query}` : ""}${location.hash ? `#${location.hash}` : ""}`;
}

/** `/w/<workspace>/competitors` → `/w/<workspace>/research/pages`. */
export function competitorsListTarget(
  workspace: string,
  location: Pick<ParsedLocation, "searchStr" | "hash">,
): string {
  return `/w/${workspace}/research/pages${tail(location)}`;
}

/**
 * Where an old competitor (or one of its scans) goes: the research page it became, read with
 * `competitors.get`; the pages list when it has none, is unknown or can't be read.
 */
export async function competitorTarget(
  queryClient: QueryClient,
  workspace: string,
  competitorId: string,
  location: Pick<ParsedLocation, "searchStr" | "hash">,
  scanId?: string,
): Promise<string> {
  const list = competitorsListTarget(workspace, location);
  if (!IdSchema.safeParse(competitorId).success) return list;
  try {
    const competitor = await queryClient.fetchQuery(legacyCompetitorQueryOptions(competitorId));
    if (!competitor.researchPageId) return list;
    const extra = scanId && IdSchema.safeParse(scanId).success ? { legacyScan: scanId } : undefined;
    return `/w/${workspace}/research/pages/${competitor.researchPageId}${tail(location, extra)}`;
  } catch {
    return list;
  }
}
