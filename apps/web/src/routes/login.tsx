import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { z } from "zod";
import { LoginForm } from "@/features/auth/LoginForm";
import { PublicFrame } from "@/features/auth/PublicFrame";
import { meQueryOptions } from "@/features/auth/queries";
import { safeNextPath } from "@/features/auth/redirect";
import { useTitle } from "@/lib/use-title";

const loginSearchSchema = z.object({
  next: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/login")({
  validateSearch: loginSearchSchema,
  beforeLoad: async ({ context, search }) => {
    // Already signed in: skip the form. Always ask the server, never the cache.
    const me = await context.queryClient
      .fetchQuery({ ...meQueryOptions(), staleTime: 0 })
      .catch(() => null);
    if (me) throw redirect({ href: safeNextPath(search.next), replace: true });
  },
  component: LoginPage,
});

function LoginPage() {
  useTitle("Sign in");
  const router = useRouter();
  const { next } = Route.useSearch();

  const onSuccess = () => router.history.replace(safeNextPath(next));

  return (
    <PublicFrame
      title="Sign in to Loomcast"
      description="Script, render and publish short videos."
      note="Loomcast is invite only. Ask your workspace owner for an account."
    >
      <LoginForm onSuccess={onSuccess} />
    </PublicFrame>
  );
}
