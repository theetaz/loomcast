import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Every signed-in page sits in the one content column that the app layout renders
// (`components/layout/PageColumn.tsx`). Its width and padding are set there and nowhere else, so
// changing that file changes every page. A page that sets the column's width or padding itself
// drifts from the others.

const root = join(import.meta.dirname, "..", "..", "..");
const source = join(root, "apps/web/src");
const column = "apps/web/src/components/layout/PageColumn.tsx";

/** The column's width token, and its page padding used as padding. */
const columnStyles = /--content-max|\b(?:md:)?p[xtb]?-\(--page-pad\)/;

function filesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return filesIn(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("page layout", () => {
  it("sets the content column's width and padding only in PageColumn", () => {
    const offenders = filesIn(source).flatMap((file) => {
      const path = relative(root, file);
      if (path === column) return [];
      return readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) => (columnStyles.test(line) ? [`${path}:${index + 1}`] : []));
    });
    expect(offenders).toEqual([]);
  });

  it("renders the column once, in the app layout", () => {
    const users = filesIn(source).flatMap((file) =>
      /<PageColumn\b/.test(readFileSync(file, "utf8")) ? [relative(root, file)] : [],
    );
    expect(users).toEqual(["apps/web/src/routes/_app.tsx"]);
  });
});
