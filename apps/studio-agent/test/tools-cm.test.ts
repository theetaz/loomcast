import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { JobErrorSchema } from "@loomcast/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  type CmError,
  CmError as CmErrorClass,
  type CmProgress,
  cmEnvironment,
  cmJobFailure,
  failureMessage,
  parseProgressLine,
  runCm,
} from "../src/tools/cm";
import { tempDir } from "./production-fakes";

// A fake `cm`: a shell script whose behaviour is picked by its first argument. It never sleeps and
// never touches the network.
const FAKE_CM = `#!/bin/sh
mode="$1"
case "$mode" in
  ok)
    echo '{"phase":"download","done":0,"total":100,"message":"download 0%"}' >&2
    echo '{"phase":"download","done":10,"total":100,"message":"download 10%"}' >&2
    echo '{"phase":"download","done":20,"total":100,"message":"download 20%"}' >&2
    echo 'a warning that is not progress' >&2
    echo '{"phase":"download","done":100,"total":100,"message":"download done"}' >&2
    echo '{"phase":"transcribe","done":1,"total":3,"message":"transcribe (1/3)"}' >&2
    echo '{"phase":"transcribe","done":2,"total":3,"message":"transcribe (2/3)"}' >&2
    echo '{"not":"progress"}' >&2
    printf '{"ok": true, "args": ['
    shift
    sep=""
    for a in "$@"; do printf '%s"%s"' "$sep" "$a"; sep=","; done
    printf ']}\\n'
    ;;
  env)
    /usr/bin/env > "$2"
    echo '{}'
    ;;
  fail)
    echo 'resolving the post' >&2
    echo 'cm: instagram: login required to see this post' >&2
    exit 1
    ;;
  envelope)
    echo 'cm: instagram asked us to slow down' >&2
    printf '{"ok":false,"error":{"kind":"%s","message":"%s","retryAfterS":%s}}\\n' "$2" "$3" "$4"
    exit 1
    ;;
  envelope-usage)
    printf '{"ok":false,"error":{"kind":"cm_failed","message":"unknown flag: --nope"}}\\n'
    exit 2
    ;;
  plainfail)
    echo 'line one' >&2
    echo 'line two' >&2
    exit 1
    ;;
  usage)
    echo 'cm: unknown flag: --nope' >&2
    exit 2
    ;;
  planned)
    echo 'cm: not implemented yet' >&2
    exit 3
    ;;
  notjson)
    echo 'hello'
    ;;
  hang)
    /usr/bin/tail -f /dev/null &
    echo $! > "$2"
    echo started >&2
    wait
    ;;
esac
`;

function fakeCm(): { cmPath: string; dir: string } {
  const dir = tempDir("loomcast-fake-cm-");
  const cmPath = join(dir, "cm");
  writeFileSync(cmPath, FAKE_CM);
  chmodSync(cmPath, 0o755);
  return { cmPath, dir };
}

const BASE_ENV = { PATH: "/usr/bin:/bin", HOME: "/tmp", LANG: "en_US.UTF-8" };

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("runCm", () => {
  it("parses the JSON result and throttles progress", async () => {
    const { cmPath } = fakeCm();
    const progress: CmProgress[] = [];
    const logs: string[] = [];
    const result = await runCm({
      cmPath,
      argv: ["ok", "--json", "--progress", "ndjson"],
      env: BASE_ENV,
      signal: new AbortController().signal,
      now: () => 0,
      onProgress: (p) => progress.push(p),
      onLog: (line) => logs.push(line),
    });
    expect(result.output).toEqual({ ok: true, args: ["--json", "--progress", "ndjson"] });
    // The first line of each phase and the completed phase; the rest fall inside one second.
    expect(progress).toEqual([
      { phase: "download", done: 0, total: 100, message: "download 0%" },
      { phase: "download", done: 100, total: 100, message: "download done" },
      { phase: "transcribe", done: 1, total: 3, message: "transcribe (1/3)" },
    ]);
    expect(logs).toEqual(["a warning that is not progress", '{"not":"progress"}']);
    expect(result.log).toEqual(logs);
  });

  it("passes progress on again once the interval has passed", async () => {
    const { cmPath } = fakeCm();
    let clock = 0;
    const progress: CmProgress[] = [];
    await runCm({
      cmPath,
      argv: ["ok"],
      env: BASE_ENV,
      signal: new AbortController().signal,
      now: () => {
        clock += 600;
        return clock;
      },
      onProgress: (p) => progress.push(p),
    });
    expect(progress.map((p) => `${p.phase}:${p.done}`)).toEqual([
      "download:0",
      "download:20",
      "download:100",
      "transcribe:1",
    ]);
  });

  it("gives cm only the allowed environment", async () => {
    const { cmPath, dir } = fakeCm();
    const out = join(dir, "env.txt");
    await runCm({
      cmPath,
      argv: ["env", out],
      cmRoot: dir,
      env: {
        ...BASE_ENV,
        HTTPS_PROXY: "http://proxy.test:3128",
        LOOMCAST_AGENT_HOME: "/private/state",
        LOOMCAST_VOICE_PROVIDER_KEY: "not-for-cm",
        SECRET: "x",
      },
      signal: new AbortController().signal,
    });
    const names = readFileSync(out, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("=")[0])
      .filter((name) => name !== "PWD" && name !== "SHLVL" && name !== "_");
    expect(names.sort()).toEqual(["CM_ROOT", "HOME", "HTTPS_PROXY", "LANG", "PATH"]);
    expect(readFileSync(out, "utf8")).toContain(`CM_ROOT=${dir}`);
  });

  it("builds the environment from the allow-list", () => {
    expect(cmEnvironment({ PATH: "/bin", CM_ROOT: "/cm", TOKEN: "x", no_proxy: "local" })).toEqual({
      PATH: "/bin",
      CM_ROOT: "/cm",
      no_proxy: "local",
    });
    expect(cmEnvironment({ CM_ROOT: "/cm" }, "/other")).toEqual({ CM_ROOT: "/other" });
  });

  it("fails with cm's error line; the text alone never decides the kind", async () => {
    const { cmPath } = fakeCm();
    const error = (await runCm({
      cmPath,
      argv: ["fail"],
      env: BASE_ENV,
      signal: new AbortController().signal,
    }).catch((e: unknown) => e)) as CmError;
    expect(error.name).toBe("CmError");
    expect(error.kind).toBe("failed");
    expect(error.exitCode).toBe(1);
    expect(error.message).toBe("instagram: login required to see this post");
    const failure = cmJobFailure(error);
    expect(failure.code).toBe("cm_failed");
    expect(failure.retryable).toBe(false);
  });

  it.each([
    "login_required",
    "private_or_removed",
    "geo_blocked",
    "rate_limited",
    "network",
    "too_long",
    "too_large",
    "unsupported_link",
    "engine_missing",
    "item_busy",
    "cm_failed",
  ])("maps the error kind %s from cm's JSON envelope", async (kind) => {
    const { cmPath } = fakeCm();
    const error = (await runCm({
      cmPath,
      argv: ["envelope", kind, "the post said no", "0"],
      env: BASE_ENV,
      signal: new AbortController().signal,
    }).catch((e: unknown) => e)) as CmError;
    expect(error.kind).toBe("failed");
    expect(cmJobFailure(error).toJobError()).toEqual({
      code: kind,
      message: "the post said no",
      // The server retries a run by its kind, with not_before; never the job at once.
      retryable: false,
      retryAfterS: 0,
    });
  });

  it("passes cm's retry hint on with the error", async () => {
    const { cmPath } = fakeCm();
    const error = (await runCm({
      cmPath,
      argv: ["envelope", "rate_limited", "HTTP 429", "90"],
      env: BASE_ENV,
      signal: new AbortController().signal,
    }).catch((e: unknown) => e)) as CmError;
    const failure = cmJobFailure(error);
    expect(failure.code).toBe("rate_limited");
    expect(failure.retryAfterS).toBe(90);
    expect(failure.toJobError()).toMatchObject({ code: "rate_limited", retryAfterS: 90 });
    // The bridge's job.fail keeps the hint: it is part of the contract's JobError.
    expect(JobErrorSchema.parse(failure.toJobError())).toMatchObject({ retryAfterS: 90 });
  });

  it("maps an unknown kind, and a usage error with an envelope, to cm_failed", async () => {
    const { cmPath } = fakeCm();
    const unknown = (await runCm({
      cmPath,
      argv: ["envelope", "disk_on_fire", "no space left", "0"],
      env: BASE_ENV,
      signal: new AbortController().signal,
    }).catch((e: unknown) => e)) as CmError;
    expect(cmJobFailure(unknown).code).toBe("cm_failed");
    expect(cmJobFailure(unknown).message).toBe("no space left");
    const usage = (await runCm({
      cmPath,
      argv: ["envelope-usage"],
      env: BASE_ENV,
      signal: new AbortController().signal,
    }).catch((e: unknown) => e)) as CmError;
    expect(usage.kind).toBe("unsupported");
    expect(cmJobFailure(usage).toJobError()).toEqual({
      code: "cm_failed",
      message: "unknown flag: --nope",
      retryable: false,
    });
  });

  it("maps an older cm's login_required pick to login_required", () => {
    const error = new CmErrorClass("failed", "cm failed", 1, [
      { ok: false, error_kind: "login_required" },
    ]);
    expect(cmJobFailure(error).code).toBe("login_required");
  });

  it("fails with the stderr tail when cm has no error line", async () => {
    const { cmPath } = fakeCm();
    const error = (await runCm({
      cmPath,
      argv: ["plainfail"],
      env: BASE_ENV,
      signal: new AbortController().signal,
    }).catch((e: unknown) => e)) as CmError;
    expect(error.message).toBe("line one\nline two");
    expect(cmJobFailure(error).toJobError()).toEqual({
      code: "cm_failed",
      message: "line one\nline two",
      retryable: false,
    });
  });

  it("reports exit codes 2 and 3 as unsupported", async () => {
    const { cmPath } = fakeCm();
    for (const mode of ["usage", "planned"]) {
      const error = (await runCm({
        cmPath,
        argv: [mode],
        env: BASE_ENV,
        signal: new AbortController().signal,
      }).catch((e: unknown) => e)) as CmError;
      expect(error.kind).toBe("unsupported");
      expect(error.message).toMatch(/^cm does not support this: /);
      expect(cmJobFailure(error).code).toBe("cm_failed");
    }
  });

  it("fails when stdout is not JSON or the binary is missing", async () => {
    const { cmPath, dir } = fakeCm();
    const notJson = (await runCm({
      cmPath,
      argv: ["notjson"],
      env: BASE_ENV,
      signal: new AbortController().signal,
    }).catch((e: unknown) => e)) as CmError;
    expect(notJson.kind).toBe("output");
    const missing = (await runCm({
      cmPath: join(dir, "nope"),
      argv: [],
      env: BASE_ENV,
      signal: new AbortController().signal,
    }).catch((e: unknown) => e)) as CmError;
    expect(missing.kind).toBe("missing");
    expect(cmJobFailure(missing).code).toBe("cm_failed");
    expect(cmJobFailure(missing).message).toMatch(/not installed/);
  });

  it("kills the whole process group on abort", async () => {
    const { cmPath, dir } = fakeCm();
    const pidFile = join(dir, "tail.pid");
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const run = runCm({
      cmPath,
      argv: ["hang", pidFile],
      env: BASE_ENV,
      signal: controller.signal,
      onLog: (line) => {
        if (line === "started") controller.abort(reason);
      },
    });
    await expect(run).rejects.toBe(reason);
    expect(existsSync(pidFile)).toBe(true);
    const tailPid = Number(readFileSync(pidFile, "utf8").trim());
    await vi.waitFor(() => expect(alive(tailPid)).toBe(false), { timeout: 5_000 });
  });

  it("stops cm after its timeout", async () => {
    const { cmPath, dir } = fakeCm();
    const error = (await runCm({
      cmPath,
      argv: ["hang", join(dir, "tail.pid")],
      env: BASE_ENV,
      signal: new AbortController().signal,
      timeoutMs: 50,
    }).catch((e: unknown) => e)) as CmError;
    expect(error.kind).toBe("timeout");
    expect(cmJobFailure(error).code).toBe("timeout");
  });
});

describe("cm output parsing", () => {
  it("reads progress lines and ignores everything else", () => {
    expect(
      parseProgressLine('{"phase":"shots","done":2,"total":9,"message":"shots (2/9)"}'),
    ).toEqual({ phase: "shots", done: 2, total: 9, message: "shots (2/9)" });
    expect(parseProgressLine('{"phase":""}')).toBeNull();
    expect(parseProgressLine("{broken")).toBeNull();
    expect(parseProgressLine("cm: boom")).toBeNull();
    expect(parseProgressLine('{"phase":"x","done":-1,"total":"y"}')).toEqual({
      phase: "x",
      done: 0,
      total: 0,
      message: "",
    });
  });

  it("prefers the last cm: line for the failure message", () => {
    expect(failureMessage(["a", "cm: first", "b", "cm: second"])).toBe("second");
    expect(failureMessage([])).toBe("cm failed without a message");
  });
});
