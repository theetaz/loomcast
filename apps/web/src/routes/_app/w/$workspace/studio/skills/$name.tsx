import { createFileRoute } from "@tanstack/react-router";
import { SkillDetail } from "@/features/skills/SkillDetail";
import { SkillSearchSchema } from "@/features/skills/search";

export const Route = createFileRoute("/_app/w/$workspace/studio/skills/$name")({
  validateSearch: SkillSearchSchema,
  staticData: { breadcrumb: (params) => params.name ?? "Skill" },
  component: StudioSkillPage,
});

/** One skill in the workspace's Studio. */
function StudioSkillPage() {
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
