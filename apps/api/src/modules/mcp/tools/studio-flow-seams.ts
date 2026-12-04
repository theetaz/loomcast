import type {
  ContentItem,
  CreateStudioLibraryItemRequest,
  CreateStudioSkillRunRequest,
  CreateStudioTextArtifactRequest,
  DevicesCapacity,
  StudioArtifact,
  StudioRequestedVia,
  StudioRun,
  StudioRunFollowUp,
} from "@loomcast/contracts";
import type { StudioActor } from "../../studio/actor";
import type { CreateRunInput } from "../../studio/runs";
import type { StudioService } from "../../studio/service";
import { McpToolError } from "./registry";

/**
 * Seams between the phase 2 MCP tools and the services workstreams A (studio runs, the Library
 * hand-off) and B (device capacity) build. The tools code against these shapes, which follow the
 * spec's REST routes (intel-spec 7b); `createMcpTools` wires the real services in once they exist.
 * Until then the defaults below answer `not_implemented`, except `createRun`, which starts the run
 * the way phase 1 does.
 */

/** How a run started over MCP was asked for: in Chat (a `producer.chat` job token) or not. */
export interface RunRequestOrigin {
  requestedVia: Extract<StudioRequestedVia, "mcp" | "chat">;
  /** The Chat conversation, so it hears when the run ends. */
  conversationId?: string;
}

/** `studio.runs.create` as phase 2 has it: idempotent, with follow-ups (spec 3b, 4b). */
export interface CreateFlowRunInput extends CreateRunInput {
  clientRequestId?: string;
  followUps?: StudioRunFollowUp[];
}

/** What the `studio.*` phase 2 tools need from workstream A's studio service. */
export interface StudioFlowService {
  /**
   * Starts a runnable tool. Answers the run an earlier request with the same `clientRequestId`
   * made, or the run queued or running with the same tool and args on the same source, with
   * `reused: true`; `followUps: ["review"]` queues the eye review when the analysis succeeds.
   */
  createRun(
    input: CreateFlowRunInput,
    actor: StudioActor,
  ): Promise<{ run: StudioRun; reused: boolean }>;
  /**
   * Queues the eye review of a succeeded `cm.analyze` run (`studio.runs.review`), with affinity to
   * the analysis's device. An active review of the same analysis is answered with `reused: true`.
   * 409 when the run is not a succeeded analysis.
   */
  reviewRun(
    analysisRunId: string,
    actor: StudioActor,
    origin: RunRequestOrigin,
  ): Promise<{ run: StudioRun; reused: boolean }>;
  /**
   * Queues a text stage's skill on the project's artifacts (`studio.skillRuns.create`). 422 for a
   * skill that does not produce text; 409 over the workspace's active skill runs.
   */
  createSkillRun(
    studioProjectId: string,
    request: CreateStudioSkillRunRequest,
    actor: StudioActor,
    origin: RunRequestOrigin,
  ): Promise<StudioRun>;
  /**
   * Saves a text artifact at the next position of its role (`studio.artifacts.createText`), so a
   * script version never overwrites another. A Chat session's job token may call it for the
   * project its conversation is about.
   */
  createText(
    studioProjectId: string,
    request: CreateStudioTextArtifactRequest,
    actor: StudioActor,
  ): Promise<StudioArtifact>;
  /**
   * Makes a draft Library item from a video or image artifact on the same stored object and links
   * it to the project (`studio.artifacts.toLibrary`). Never schedules.
   */
  sendToLibrary(
    artifactId: string,
    request: CreateStudioLibraryItemRequest,
    actor: StudioActor,
  ): Promise<ContentItem>;
}

/** What `device.capacity` needs from workstream B's capacity reader. */
export interface DeviceCapacityReader {
  /** The user's paired devices (revoked ones left out) and the queued jobs per class. */
  forUser(userId: string): Promise<DevicesCapacity>;
}

export function notImplemented(what: string): McpToolError {
  return new McpToolError("not_implemented", `${what} is not available on this server yet.`);
}

/**
 * TODO(A): replace with workstream A's studio service: `runs.create` answering `{run, reused}`
 * with `clientRequestId` and `followUps`, `runs.review`, `skillRuns.create`,
 * `artifacts.createText` and `artifacts.toLibrary` (or their phase 2 names).
 */
export function pendingStudioFlowService(
  studio: Pick<StudioService, "runs" | "artifacts">,
): StudioFlowService {
  return {
    async createRun(input, actor) {
      const { clientRequestId: _clientRequestId, followUps: _followUps, ...phase1 } = input;
      return { run: await studio.runs.create(phase1, actor), reused: false };
    },
    async reviewRun() {
      throw notImplemented("The eye review");
    },
    async createSkillRun() {
      throw notImplemented("Running a skill");
    },
    async createText(studioProjectId, request, actor) {
      // Phase 1 adds text outside runs at position 0 and holds a job token to its own run, so the
      // Chat session writes as its user here; A's createText numbers the versions.
      const asUser: StudioActor = actor.kind === "token" ? { ...actor, jobId: null } : actor;
      const added = await studio.artifacts.add(
        {
          studioProjectId,
          kind: "document",
          role: request.role,
          title: request.title,
          text: request.text,
        },
        asUser,
      );
      return added.artifact;
    },
    async sendToLibrary() {
      throw notImplemented("Sending to the Library");
    },
  };
}

/** TODO(B): replace with workstream B's `CapacityReader` (`modules/devices/capacity.ts`). */
export const pendingDeviceCapacity: DeviceCapacityReader = {
  async forUser() {
    throw notImplemented("Device capacity");
  },
};
