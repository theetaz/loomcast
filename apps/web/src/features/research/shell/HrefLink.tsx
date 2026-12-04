import { Link, useRouter } from "@tanstack/react-router";
import type { ComponentProps } from "react";

/**
 * A router link to a full address (path, query and hash), such as a post page that joins the
 * route tree with another workstream. It navigates inside the app like any other link.
 */
export function HrefLink({ href, ...props }: { href: string } & Omit<ComponentProps<"a">, "href">) {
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
