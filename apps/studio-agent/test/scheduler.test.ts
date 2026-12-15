import { writeFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { silentLogger } from "../src/logger";
import { listenForWorkers, ResourcePool, readSchedule } from "../src/scheduler";
import { tempAgentPaths } from "./helpers";

const slots = { render: 1, producer: 1, tool: 2 };
const running = { render: 0, producer: 0, tool: 1 };

test("shares weighted units across all classes, pauses admission, releases once", () => {
  const pool = new ResourcePool(
    3,
    slots,
    () => running,
    () => {},
  );
  const release = pool.acquire("producer");
  expect(pool.snapshot().free).toEqual({ render: 0, producer: 0, tool: 1 });
  expect(pool.acquire("render")).toBeNull();
  pool.pause("battery");
  expect(pool.snapshot().free).toEqual({ render: 0, producer: 0, tool: 0 });
  release?.();
  release?.();
  pool.pause(null);
  expect(pool.snapshot().used).toBe(1);
  expect(pool.acquire("render")).not.toBeNull();
  expect(pool.snapshot().free).toEqual({ render: 0, producer: 0, tool: 0 });
});

test("explicit configuration only, malformed settings fail closed", () => {
  const home = dirname(tempAgentPaths().home);
  expect(readSchedule(home)).toBeUndefined();
  writeFileSync(join(home, "scheduling.json"), '{"units":4}');
  expect(readSchedule(home)).toEqual({ units: 4, researchPaused: false });
  writeFileSync(join(home, "scheduling.json"), '{"units":0}');
  expect(() => readSchedule(home)).toThrow();
});

test("concurrent clients cannot double-book and a dropped socket returns its lease", async () => {
  const home = dirname(tempAgentPaths().home);
  const pool = new ResourcePool(
    3,
    slots,
    () => running,
    () => {},
  );
  const close = await listenForWorkers(home, pool, silentLogger, async () => null);
  const clients: Socket[] = [];
  const request = (verb: string) =>
    new Promise<boolean>((resolve, reject) => {
      const conn = createConnection(join(home, "scheduler.sock"));
      clients.push(conn);
      conn.on("error", reject);
      conn.once("data", (chunk) => resolve(JSON.parse(chunk.toString()).granted));
      conn.write(`${verb}\n`);
    });
  try {
    expect(await request("status")).toBe(false);
    const grants = await Promise.all([request("render"), request("render"), request("producer")]);
    expect(grants.filter(Boolean)).toHaveLength(1);
    expect(pool.snapshot().used).toBeLessThanOrEqual(3);
    for (const conn of clients) conn.destroy();
    await expect.poll(() => pool.snapshot().used).toBe(1);
    expect(await request("producer")).toBe(true);
  } finally {
    close();
  }
});
