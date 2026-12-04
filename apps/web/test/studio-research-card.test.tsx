import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { researchSeed } from "@/mocks/research";
import { researchPostsFromSeed, seedResearchPosts } from "@/mocks/research-post-handlers";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const researchCard = () => screen.findByRole("region", { name: /^Research/ });

function setup(withResearch: boolean) {
  const { db, workspace } = studioSetup();
  const seed = researchSeed(workspace.id, Date.now());
  seedResearchPosts(db, {
    ...researchPostsFromSeed(seed),
    projectResearch: withResearch ? { [ids.tunnel]: seed.projectResearch } : {},
  });
  return { db, seed };
}

describe("a project's Research card", () => {
  it("lists the post the project started from and related ones", async () => {
    const { db, seed } = setup(true);
    renderApp(`${projectPath(ids.tunnel)}?tab=outputs`, db);

    const card = await researchCard();
    const started = await within(card).findByRole("list", { name: "Started from" });
    expect(within(card).getByText("1 post")).toBeVisible();
    const [first] = within(started).getAllByRole("listitem");
    expect(
      within(first as HTMLElement).getByRole("link", { name: "How a hole becomes a tunnel" }),
    ).toHaveAttribute("href", `/w/unfolded/research/posts/${seed.posts.done.id}`);
    expect(within(first as HTMLElement).getByText("47×")).toBeVisible();
    expect(
      within(first as HTMLElement).getByText(/@mildly\.elsewhere · TikTok · breakout/),
    ).toBeVisible();

    const related = within(card).getByRole("list", { name: "Related" });
    expect(within(related).getAllByRole("listitem")).toHaveLength(2);

    // It sits under the Outputs card in the same tab.
    const outputs = screen.getByRole("region", { name: /^Outputs/ });
    expect(outputs.nextElementSibling).toBe(card);
  });

  it("says how a project gets research when it has none", async () => {
    const { db } = setup(false);
    renderApp(`${projectPath(ids.tunnel)}?tab=outputs`, db);

    const card = await researchCard();
    expect(await within(card).findByText("No research yet")).toBeVisible();
    expect(within(card).getByText("No posts yet")).toBeVisible();
    expect(within(card).getByRole("link", { name: "Browse research posts" })).toHaveAttribute(
      "href",
      "/w/unfolded/research/posts",
    );
  });
});
