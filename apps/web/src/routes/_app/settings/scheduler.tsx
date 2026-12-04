import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { SchedulerSettings } from "@/features/scheduler-admin/SchedulerSettings";
import { TASK_VIEWS } from "@/features/scheduler-admin/search";
import { pageParam, sizeParam } from "@/lib/page-search";
import { useTitle } from "@/lib/use-title";

/** `?status=failed` shows failed tasks; dead tasks otherwise. `page` and `size` page the table. */
const SchedulerSearchSchema = z.object({
  status: z.enum(TASK_VIEWS).optional().catch(undefined),
  page: pageParam,
  size: sizeParam,
});

export const Route = createFileRoute("/_app/settings/scheduler")({
  validateSearch: SchedulerSearchSchema,
  staticData: { breadcrumb: "Scheduler" },
  component: SchedulerPage,
});

function SchedulerPage() {
  useTitle("Scheduler");
  const { status, page, size } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SchedulerSettings
      view={status ?? "dead"}
      paging={{ page, size }}
      // Another status starts again on the first page; the size is kept.
      onViewChange={(next) =>
        void navigate({
          search: { ...(size ? { size } : {}), ...(next === "dead" ? {} : { status: next }) },
          replace: true,
        })
      }
    />
  );
}
