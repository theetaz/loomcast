import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@loomcast/ui/components/breadcrumb";
import { Link, useMatches, useRouter, useRouterState } from "@tanstack/react-router";
import { type ComponentProps, Fragment, type ReactNode } from "react";
import { DEFAULT_ORIGIN, originCrumbs, parseOrigin } from "@/app/nav/origin";
import "./breadcrumb-types";

interface Crumb {
  id: string;
  label: ReactNode;
  /** A route's own crumb links by its pathname; an origin crumb by a full address. */
  to: { pathname: string } | { href: string };
}

/**
 * Builds the trail from the `breadcrumb` static data of the matched routes.
 * Parents link back; the current page is plain text. Phones show only the
 * current page. A page with `originCrumbs` gets the parents of where it was
 * opened from (`from`, and the exact address in `originHref`) before its own crumb.
 */
export function Breadcrumbs() {
  const matches = useMatches();
  const originHref = useRouterState({ select: (state) => state.location.state.originHref });
  const crumbs = matches.flatMap((match): Crumb[] => {
    const crumb = match.staticData.breadcrumb;
    if (!crumb) return [];
    const params = match.params as Record<string, string>;
    const own: Crumb = {
      id: match.id,
      to: { pathname: match.pathname },
      label: typeof crumb === "string" ? crumb : crumb(params),
    };
    if (!match.staticData.originCrumbs || params.workspace === undefined) return [own];
    const from = (match.search as { from?: unknown }).from;
    const origin = parseOrigin(typeof from === "string" ? from : undefined) ?? DEFAULT_ORIGIN;
    const parents = originCrumbs(origin, params.workspace, originHref).map(
      (parent): Crumb => ({ id: parent.id, label: parent.label, to: { href: parent.href } }),
    );
    return [...parents, own];
  });

  return (
    <Breadcrumb className="min-w-0 flex-1">
      <BreadcrumbList className="flex-nowrap">
        {crumbs.map((crumb, index) => {
          if (index === crumbs.length - 1) {
            return (
              <BreadcrumbItem key={crumb.id} className="min-w-0">
                <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
              </BreadcrumbItem>
            );
          }
          return (
            <Fragment key={crumb.id}>
              <BreadcrumbItem className="hidden shrink-0 sm:inline-flex">
                <BreadcrumbLink asChild>
                  {"href" in crumb.to ? (
                    <HrefLink href={crumb.to.href}>{crumb.label}</HrefLink>
                  ) : (
                    <Link to={crumb.to.pathname}>{crumb.label}</Link>
                  )}
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="hidden sm:block" />
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/** A router link to a full address (path and query), such as an origin's `originHref`. */
function HrefLink({ href, ...props }: { href: string } & Omit<ComponentProps<"a">, "href">) {
  const router = useRouter();
  const url = new URL(href, "http://loomcast.invalid");
  return (
    <Link
      {...props}
      to={url.pathname}
      search={router.options.parseSearch(url.search)}
      hash={url.hash.slice(1) || undefined}
    />
  );
}
