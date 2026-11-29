import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@loomcast/ui/components/breadcrumb";
import { Link, useMatches } from "@tanstack/react-router";
import { Fragment } from "react";
import "./breadcrumb-types";

/**
 * Builds the trail from the `breadcrumb` static data of the matched routes.
 * Parents link back; the current page is plain text. Phones show only the
 * current page.
 */
export function Breadcrumbs() {
  const matches = useMatches();
  const crumbs = matches.flatMap((match) => {
    const crumb = match.staticData.breadcrumb;
    if (!crumb) return [];
    const params = match.params as Record<string, string>;
    return [
      {
        id: match.id,
        pathname: match.pathname,
        label: typeof crumb === "string" ? crumb : crumb(params),
      },
    ];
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
                  <Link to={crumb.pathname}>{crumb.label}</Link>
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
