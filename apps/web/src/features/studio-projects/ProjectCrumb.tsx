import { IdSchema } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { projectQueryOptions } from "./queries";

// Its own module: route breadcrumbs load with the app, so they must not pull in the project page.
export function ProjectCrumb({ id }: { id: string }) {
  const query = useQuery({ ...projectQueryOptions(id), enabled: IdSchema.safeParse(id).success });
  if (query.data) return <>{query.data.project.title}</>;
  if (query.isPending) {
    return <Skeleton aria-hidden="true" className="inline-block h-3 w-28 align-middle" />;
  }
  return <>Project</>;
}
