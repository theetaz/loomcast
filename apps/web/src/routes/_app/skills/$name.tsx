import { createFileRoute } from "@tanstack/react-router";
import { SkillDetail } from "@/features/skills/SkillDetail";
import { redirectCatalogueIntoWorkspace } from "@/features/skills/scope";
import { SkillSearchSchema } from "@/features/skills/search";

/** One skill across every workspace; inside a workspace's scope it opens there, keeping `?version=`. */
export const Route = createFileRoute("/_app/skills/$name")({
  validateSearch: SkillSearchSchema,
  beforeLoad: ({ context, location, params }) =>
    redirectCatalogueIntoWorkspace(
      context.queryClient,
      location,
      `/studio/skills/${encodeURIComponent(params.name)}`,
    ),
  staticData: { breadcrumb: (params) => params.name ?? "Skill" },
  component: SkillPage,
});

function SkillPage() {
  const { name } = Route.useParams();
  const { version, file } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SkillDetail
      key={name}
      name={name}
      version={version}
      file={file}
      onSelect={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
