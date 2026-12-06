import type { DevicesCapacity, StudioPlan, StudioPlanStep } from "@loomcast/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  availableRuntimes,
  chatModelStorageKey,
  readStoredChatModel,
  writeStoredChatModel,
} from "@/features/conversation/ChatModelMenu";
import { PlanPanel, stepStatusLabel } from "@/features/conversation/PlanPanel";
import { ReviewDecisionNote } from "@/features/studio-projects/ChatApproval";
import { ModelChip } from "@/features/studio-projects/ModelChip";
import { runningModelsByStage } from "@/features/studio-projects/StageMap";
import { server } from "./support/server";

const projectId = "0190f3c2-6b1d-7d55-a3a8-1c2d3e4f5a6b";

function step(overrides: Partial<StudioPlanStep>): StudioPlanStep {
  return {
    id: "script",
    title: "Write the script",
    stage: "script",
    kind: null,
    model: null,
    dependsOn: [],
    status: "queued",
    summary: null,
    runId: null,
    artifactIds: [],
    cancelRequested: false,
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

function planOf(steps: StudioPlanStep[], status: StudioPlan["status"] = "active"): StudioPlan {
  return {
    goal: "Script and scene",
    messageId: null,
    jobId: null,
    status,
    steps,
    createdAt: "2026-12-06T10:00:00.000Z",
    updatedAt: "2026-12-06T10:00:00.000Z",
  };
}

function withQuery(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

afterEach(() => {
  window.localStorage.clear();
});

describe("chat model choice", () => {
  it("offers the second runtime only where an online Mac reports it", () => {
    const capacity = (online: boolean, runtimes?: ("claude" | "codex")[]): DevicesCapacity =>
      ({
        devices: [{ id: "d", online, ...(runtimes === undefined ? {} : { runtimes }) }],
        queued: {},
      }) as unknown as DevicesCapacity;
    expect(availableRuntimes(undefined)).toEqual(["claude"]);
    expect(availableRuntimes(capacity(true))).toEqual(["claude"]);
    expect(availableRuntimes(capacity(false, ["claude", "codex"]))).toEqual(["claude"]);
    expect(availableRuntimes(capacity(true, ["claude", "codex"]))).toEqual(["claude", "codex"]);
  });

  it("remembers the model per project and forgets unknown values", () => {
    expect(readStoredChatModel(projectId)).toBe("default");
    writeStoredChatModel(projectId, "fable-5.2");
    expect(window.localStorage.getItem(chatModelStorageKey(projectId))).toBe("fable-5.2");
    expect(readStoredChatModel(projectId)).toBe("fable-5.2");
    expect(readStoredChatModel("another")).toBe("default");
    writeStoredChatModel(projectId, "default");
    expect(window.localStorage.getItem(chatModelStorageKey(projectId))).toBeNull();
    window.localStorage.setItem(chatModelStorageKey(projectId), "gpt-9");
    expect(readStoredChatModel(projectId)).toBe("default");
  });

  it("shows which model made a run or an output", () => {
    const { container, rerender } = render(<ModelChip model="haiku-5.5" />);
    expect(screen.getByText("Haiku 5.5")).toHaveAttribute("title", "Made by Haiku 5.5");
    rerender(<ModelChip model={null} />);
    expect(container.querySelector("[data-slot=model-chip]")).toBeNull();
  });
});

describe("the plan in the chat panel", () => {
  it("lists steps with their status, model and stage link", async () => {
    const opened: string[] = [];
    withQuery(
      <PlanPanel
        projectId={projectId}
        plan={planOf([
          step({ status: "done", model: "fable-5.2" }),
          step({
            id: "scene",
            title: "Build the scene",
            stage: "visuals",
            model: "codex",
            status: "running",
            cancelRequested: true,
          }),
          step({ id: "report", title: "Report", stage: null, dependsOn: ["scene"] }),
        ])}
        onSelectStage={(stage) => opened.push(stage)}
      />,
    );
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Done");
    expect(rows[0]).toHaveTextContent("Fable 5.2");
    expect(rows[1]).toHaveTextContent("Stopping…");
    expect(rows[1]).toHaveTextContent("Codex");
    expect(rows[2]).toHaveTextContent("Default");
    expect(screen.getByText(/In progress · 1\/3/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Open the Script stage/ }));
    expect(opened).toEqual(["script"]);
    expect(stepStatusLabel({ status: "done", cancelRequested: true })).toBe("Done");
  });

  it("stops a step and the whole plan after asking once more", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post("*/api/studio/projects/:id/plan/stop", async ({ request }) => {
        const body = await request.json();
        bodies.push(body);
        return HttpResponse.json(planOf([step({ status: "cancelled" })], "cancelled"));
      }),
    );
    const user = userEvent.setup();
    withQuery(
      <PlanPanel
        projectId={projectId}
        plan={planOf([step({ status: "running" }), step({ id: "voice", title: "Voice" })])}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Stop Voice" }));
    await user.click(screen.getByRole("button", { name: "Confirm stopping Voice" }));
    await waitFor(() => expect(bodies).toEqual([{ stepId: "voice" }]));
    await user.click(screen.getByRole("button", { name: /Stop plan/ }));
    await user.click(screen.getByRole("button", { name: "Stop everything" }));
    await waitFor(() => expect(bodies).toEqual([{ stepId: "voice" }, {}]));
  });

  it("offers no stop once the plan has ended", () => {
    withQuery(
      <PlanPanel projectId={projectId} plan={planOf([step({ status: "done" })], "done")} />,
    );
    expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull();
  });

  it("marks the stages a worker is busy on", () => {
    const running = runningModelsByStage(
      planOf([
        step({ status: "running", model: "fable-5.2", stage: "visuals" }),
        step({ id: "b", status: "queued", model: "codex", stage: "visuals" }),
        step({ id: "c", status: "running", model: null, stage: "script" }),
      ]),
    );
    expect(running.get("visuals")).toEqual(["Fable 5.2"]);
    expect(running.get("script")).toEqual(["Default"]);
    expect(runningModelsByStage(null).size).toBe(0);
  });
});

describe("a review approved in chat", () => {
  it("shows the owner's quoted words", () => {
    const { container, rerender } = render(
      <ReviewDecisionNote
        review={{ decisionNote: "Approved in chat: the script and then the voice" }}
      />,
    );
    expect(screen.getByText("Approved in chat")).toBeInTheDocument();
    expect(container.querySelector("q")).toHaveTextContent("the script and then the voice");
    rerender(<ReviewDecisionNote review={{ decisionNote: "Looks good" }} />);
    expect(screen.getByText("Looks good")).toBeInTheDocument();
    expect(screen.queryByText("Approved in chat")).toBeNull();
  });
});
