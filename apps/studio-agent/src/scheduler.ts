import { execFile } from "node:child_process";
import { readFileSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ConcurrencyClass, Credits } from "@loomcast/contracts";
import { z } from "zod";
import type { Logger } from "./logger";
import { isNotFound } from "./private-fs";

const cost = { render: 2, producer: 1, tool: 1 };
const zero = { render: 0, producer: 0, tool: 0 };

export function readSchedule(home: string) {
  try {
    const data = readFileSync(join(home, "scheduling.json"), "utf8");
    return z
      .object({
        units: z.number().int().min(2).max(128),
        researchPaused: z.boolean().default(false),
      })
      .strict()
      .parse(JSON.parse(data));
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

// All reads and admissions run synchronously on the same event loop as job.assign.
// Credits are alternatives. Each admission rechecks the combined budget.
export class ResourcePool {
  readonly #external = { ...zero };
  #paused: string | null = null;
  constructor(
    readonly units: number,
    readonly slots: Credits,
    readonly running: () => Credits,
    readonly changed: () => void,
  ) {}

  snapshot() {
    const running = this.running();
    const counts = {
      render: running.render + this.#external.render,
      producer: running.producer + this.#external.producer,
      tool: running.tool + this.#external.tool,
    };
    const used =
      counts.render * cost.render + counts.producer * cost.producer + counts.tool * cost.tool;
    const free = (cls: ConcurrencyClass) =>
      this.#paused === null
        ? Math.max(
            0,
            Math.min(this.slots[cls] - counts[cls], Math.floor((this.units - used) / cost[cls])),
          )
        : 0;
    return {
      units: this.units,
      used,
      paused: this.#paused,
      running,
      external: { ...this.#external },
      free: { render: free("render"), producer: free("producer"), tool: free("tool") },
    };
  }

  pause(reason: string | null) {
    if (reason === this.#paused) return;
    this.#paused = reason;
    this.changed();
  }

  acquire(cls: "render" | "producer"): (() => void) | null {
    if (this.snapshot().free[cls] === 0) return null;
    this.#external[cls]++;
    this.changed();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#external[cls]--;
      this.changed();
    };
  }
}

const run = promisify(execFile);
async function health(): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  const [power, memory] = await Promise.all([
    run("/usr/bin/pmset", ["-g", "batt"], { timeout: 2000 }),
    run("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"], { timeout: 2000 }),
  ]);
  if (memory.stdout.trim() !== "1") return "memory pressure";
  if (power.stdout.includes("Battery Power")) return "battery";
  return null;
}

// One newline-terminated verb per connection. A grant lives exactly as long as
// the socket. No job data, paths, credentials or commands cross this interface.
function serve(socket: Socket, pool: ResourcePool) {
  let pending = "";
  let answered = false;
  socket.on("error", () => socket.destroy());
  socket.setTimeout(5000, () => socket.destroy());
  socket.on("data", (chunk: Buffer) => {
    if (answered || chunk.length + pending.length > 32) {
      socket.destroy();
      return;
    }
    pending += chunk.toString("utf8");
    if (!pending.includes("\n")) return;
    answered = true;
    const reply = (granted: boolean) => `${JSON.stringify({ granted, ...pool.snapshot() })}\n`;
    if (pending === "status\n") {
      socket.end(reply(false));
      return;
    }
    if (pending !== "render\n" && pending !== "producer\n") {
      socket.destroy();
      return;
    }
    const release = pool.acquire(pending === "render\n" ? "render" : "producer");
    if (!release) {
      socket.end(reply(false));
      return;
    }
    socket.setTimeout(0);
    socket.once("close", release);
    socket.write(reply(true));
  });
}

async function clearStaleSocket(path: string) {
  await new Promise<void>((resolve, reject) => {
    const client = createConnection(path);
    client.once("connect", () => {
      client.destroy();
      reject(new Error("A scheduler is already running"));
    });
    client.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ECONNREFUSED") {
        try {
          unlinkSync(path);
        } catch (e) {
          if (!isNotFound(e)) {
            reject(e);
            return;
          }
        }
      } else if (!isNotFound(error)) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

/** The agent state directory is private (0700). Keep the scheduler off TCP. */
export async function listenForWorkers(
  home: string,
  pool: ResourcePool,
  log: Logger,
  probe = health,
) {
  const path = join(home, "scheduler.sock");
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    serve(socket, pool);
  });
  let stopped = false;
  let checking = false;
  const check = async () => {
    if (checking || stopped) return;
    checking = true;
    const reason = await probe().catch(() => "power or memory probe unavailable");
    checking = false;
    if (!stopped) pool.pause(reason);
  };
  await check();
  await clearStaleSocket(path);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve();
    });
  });
  server.on("error", (error) => {
    log.error("scheduler unavailable", { error: error.message });
  });
  const timer = setInterval(() => void check(), 10000);
  timer.unref();
  log.info("shared scheduler ready", { units: pool.units });
  return () => {
    stopped = true;
    clearInterval(timer);
    server.close();
    for (const socket of sockets) socket.destroy();
  };
}
