import {
  type ApiError,
  type DevicesCapacity,
  isActiveStudioRunStatus,
  routes,
  STUDIO_REVIEW_LABEL,
  STUDIO_REVIEW_TOOL,
  type StudioRun,
} from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import { type MockDb, mockId, publish } from "./db";
import { mockStudioRun } from "./studio";
import { mockStudioOf, touchStudioProject } from "./studio-handlers";
import { mockDeviceCapacity } from "./studio-runs";

// The mock API of phase 2 of Studio projects (spec sections 3 and 4) over the fixtures in
// `studio-runs.ts`: the Macs' capacity and the run actions. It answers like the API: the same
// statuses, the same 404, 409 and 422 rules, and the live events the server publishes.

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

function apiError(status: number, code: string, message: string) {
  return HttpResponse.json<ApiError>({ error: { code, message } }, { status });
}

const unauthorized = () => apiError(401, "unauthorized", "Sign in to continue.");
const runNotFound = () => apiError(404, "not_found", "No run has that id.");

const capacityByDb = new WeakMap<MockDb, DevicesCapacity>();

/**
 * The capacity `devices.capacity` answers: what a test set with `setMockCapacity`, or one free
 * slot of each class per paired Mac that is online, with the studio runs that are queued.
 */
export function mockCapacityOf(db: MockDb): DevicesCapacity {
  const set = capacityByDb.get(db);
  if (set) return set;
  const queued = mockStudioOf(db).runs.filter((run) => run.status === "queued");
  return {
    devices: db.devices
      .filter((device) => device.revokedAt === null)
      .map((device) =>
        mockDeviceCapacity({
          id: device.id,
          name: device.name,
          online: device.online,
          agentVersion: device.agentVersion,
          ...(device.online
            ? {}
            : {
                classes: {
                  producer: { slots: 0, busy: 0 },
                  render: { slots: 0, busy: 0 },
                  tool: { slots: 0, busy: 0 },
                },
              }),
        }),
      ),
    queued: {
      producer: queued.filter((run) => run.kind === "skill" || run.kind === "review").length,
      render: 0,
      tool: queued.filter((run) => run.kind === "tool").length,
    },
  };
}

/** Sets what `devices.capacity` answers and publishes `devices.capacity.changed`. */
export function setMockCapacity(db: MockDb, capacity: DevicesCapacity) {
  capacityByDb.set(db, capacity);
  publish(db, { type: "devices.capacity.changed", payload: { capacity } });
}

/** Stores a run's new state and publishes it, like the API after every change of a run. */
export function saveMockRun(db: MockDb, run: StudioRun): StudioRun {
  const rows = mockStudioOf(db);
  const index = rows.runs.findIndex((entry) => entry.id === run.id);
  if (index === -1) rows.runs.unshift(run);
  else rows.runs[index] = run;
  publish(db, { type: "studio.run.updated", payload: { run } });
  touchStudioProject(db, run.studioProjectId);
  return run;
}

export function createStudioRunHandlers(db: MockDb) {
  const studio = () => mockStudioOf(db);
  const findRun = (id: unknown) => studio().runs.find((run) => run.id === id);

  return [
    http.get(path("devices.capacity"), () =>
      db.signedIn ? HttpResponse.json(mockCapacityOf(db)) : unauthorized(),
    ),

    http.post(path("studio.runs.retryNow"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const run = findRun(params.id);
      if (!run) return runNotFound();
      if (run.status !== "queued" || run.wait?.reason !== "backoff") {
        return apiError(409, "conflict", "This run is not waiting to be retried.");
      }
      return HttpResponse.json(saveMockRun(db, { ...run, wait: { reason: "busy", ahead: 0 } }));
    }),

    http.post(path("studio.runs.review"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const analysis = findRun(params.id);
      if (!analysis) return runNotFound();
      if (analysis.kind !== "tool" || analysis.tool !== "cm.analyze") {
        return apiError(422, "validation_failed", "Only an analysis can be checked by eye.");
      }
      if (analysis.status !== "succeeded") {
        return apiError(422, "validation_failed", "Check an analysis by eye once it succeeded.");
      }
      const active = studio().runs.find(
        (run) =>
          run.kind === "review" &&
          run.parentRunId === analysis.id &&
          isActiveStudioRunStatus(run.status),
      );
      if (active) return HttpResponse.json(active, { status: 201 });
      // Tied to the Mac that holds the analysis: it waits for that Mac.
      const device = analysis.device;
      const run = mockStudioRun({
        id: mockId(),
        studioProjectId: analysis.studioProjectId,
        workspaceId: analysis.workspaceId,
        sourceId: analysis.sourceId,
        stage: analysis.stage,
        kind: "review",
        tool: STUDIO_REVIEW_TOOL,
        toolLabel: STUDIO_REVIEW_LABEL,
        parentRunId: analysis.id,
        status: "queued",
        wait: device
          ? {
              reason: device.online ? "device_busy" : "device_offline",
              deviceId: device.id,
              deviceName: device.name,
              ...(device.online ? { ahead: 0 } : {}),
            }
          : { reason: "busy", ahead: 0 },
        requestedBy: { kind: "user", userId: db.user.id, label: db.user.name },
        createdAt: new Date().toISOString(),
      });
      return HttpResponse.json(saveMockRun(db, run), { status: 201 });
    }),
  ];
}
