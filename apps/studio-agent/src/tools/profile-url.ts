import { RESEARCH_HANDLE_RE, type ResearchPlatform, researchProfileUrl } from "@loomcast/contracts";
import { ToolArgsError } from "./registry";

// The profile URL `cm research page` lists, built here from the task's platform and stored handle.
// Nothing a person typed reaches the command line: the handle must be a stored one (lowercase,
// `RESEARCH_HANDLE_RE`, not a flag, not only dots) and the URL comes from a fixed pattern per
// platform (`researchProfileUrl`).

/** The platforms `cm` lists; Facebook pages take pasted links only. */
export function cmListsPlatform(platform: ResearchPlatform): boolean {
  return platform !== "facebook";
}

/**
 * The profile URL of `handle` on `platform`. Throws a `ToolArgsError` for a handle that is not a
 * stored one or a platform `cm` does not list.
 */
export function profileUrlFor(platform: ResearchPlatform, handle: string): string {
  if (!cmListsPlatform(platform)) {
    throw new ToolArgsError(`cm does not list ${platform} pages`);
  }
  if (
    !RESEARCH_HANDLE_RE.test(handle) ||
    handle !== handle.toLowerCase() ||
    handle.startsWith("-") ||
    /^\.+$/.test(handle)
  ) {
    throw new ToolArgsError("The page's handle is not one the platforms allow");
  }
  return researchProfileUrl(platform, handle);
}
