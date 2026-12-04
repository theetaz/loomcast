import { IdSchema } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { postTitle } from "../posts/format";
import { postDetailQueryOptions } from "../posts/queries";

// Its own module: route breadcrumbs load with the app, so they must not pull in the post page.
export function PostCrumb({ id }: { id: string }) {
  const query = useQuery({
    ...postDetailQueryOptions(id),
    enabled: IdSchema.safeParse(id).success,
  });
  if (query.data) return <>{postTitle(query.data.post)}</>;
  if (query.isPending) {
    return <Skeleton aria-hidden="true" className="inline-block h-3 w-28 align-middle" />;
  }
  return <>Post</>;
}
