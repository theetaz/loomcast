import { IdSchema } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { skillDraftQueryOptions } from "./queries";

// Its own module: route breadcrumbs load with the app, so they must not pull in the review page.
export function DraftCrumb({ id }: { id: string }) {
  const query = useQuery({
    ...skillDraftQueryOptions(id),
    enabled: IdSchema.safeParse(id).success,
  });
  if (query.data) return <span className="font-mono">{query.data.name}</span>;
  if (query.isPending) {
    return <Skeleton aria-hidden="true" className="inline-block h-3 w-28 align-middle" />;
  }
  return <>Draft</>;
}
