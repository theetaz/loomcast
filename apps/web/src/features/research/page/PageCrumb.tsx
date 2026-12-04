import { IdSchema } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { pageName } from "../format";
import { researchPageQueryOptions } from "../queries";

// Its own module: route breadcrumbs load with the app, so they must not pull in the pages.
export function PageCrumb({ id }: { id: string }) {
  const valid = IdSchema.safeParse(id).success;
  const query = useQuery({ ...researchPageQueryOptions(id), enabled: valid });
  if (query.data) return <>{pageName(query.data.page)}</>;
  if (valid && query.isPending) {
    return <Skeleton aria-hidden="true" className="inline-block h-3 w-28 align-middle" />;
  }
  return <>Page</>;
}
