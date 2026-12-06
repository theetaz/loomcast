import { readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { SKILL_NAME_RE } from "@loomcast/contracts";
import { isStrictlyInside } from "./permissions";

/** The most SKILL.md text a chat brief carries; the session can read the rest from the folder. */
export const MAX_CHAT_SKILL_CHARS = 60_000;

/** The project a chat turn is about, as the `producer.chat` payload names it. */
export interface ChatProjectInfo {
  readonly title: string;
  /** The project's folder relative to the Content Machine workspace. */
  readonly localPath: string | null;
  readonly skill: string | null;
}

/** The project's skill, read from the Content Machine workspace. */
export interface ChatSkill {
  readonly name: string;
  /** The skill's folder (absolute). */
  readonly dir: string;
  /** SKILL.md, cut to `MAX_CHAT_SKILL_CHARS`. */
  readonly text: string;
  readonly truncated: boolean;
}

/** Where and how a shell chat session runs. */
export interface ChatShell {
  /** The Content Machine workspace (`cmRoot`), symlinks resolved: writes stay inside it. */
  readonly root: string;
  /** The session's working directory: the project's folder, else the workspace itself. */
  readonly cwd: string;
  /** True when `cwd` is the project's own folder. */
  readonly inProjectFolder: boolean;
  /** Directories put first on the session's PATH, such as the folder of the pinned `cm`. */
  readonly pathDirs: readonly string[];
  /** The project's skill, when the workspace has it. */
  readonly skill: ChatSkill | null;
  /** Paths the session's commands may not name (the agent's state and the token folder). */
  readonly deniedPaths: readonly string[];
}

export interface ChatShellConfig {
  /** `chatShell` in the agent's config: the owner's opt-in. */
  readonly chatShell?: boolean | undefined;
  readonly cmRoot?: string | undefined;
  readonly cmPath?: string | undefined;
}

/**
 * The shell setup of a chat turn, or null when the turn runs as before (no shell, the workspace
 * folder). A turn gets a shell only when the Mac's owner turned `chatShell` on, `cmRoot` is set
 * and exists, and the turn is in a studio project's conversation. The working directory is the
 * project's folder (`<cmRoot>/<localPath>`) when it resolves inside `cmRoot` and is a directory,
 * else `cmRoot` itself: never anywhere outside it.
 */
export async function resolveChatShell(
  config: ChatShellConfig,
  project: ChatProjectInfo | undefined,
  agentHome: string,
  home: string = homedir(),
): Promise<ChatShell | null> {
  if (config.chatShell !== true || config.cmRoot === undefined || project === undefined) {
    return null;
  }
  let root: string;
  try {
    root = await realpath(config.cmRoot);
    if (!(await stat(root)).isDirectory()) return null;
  } catch {
    return null;
  }
  const folder = project.localPath === null ? null : await projectFolder(root, project.localPath);
  const cwd = folder ?? root;
  const pathDirs =
    config.cmPath !== undefined && isAbsolute(config.cmPath) ? [dirname(config.cmPath)] : [];
  const skill =
    project.skill === null ? null : await findChatSkill(root, project.skill, project.localPath);
  return {
    root,
    cwd,
    inProjectFolder: folder !== null,
    pathDirs,
    skill,
    deniedPaths: await deniedShellPaths(agentHome, home),
  };
}

/**
 * `<root>/<localPath>` with symlinks resolved, when it is a directory inside `root` (or `root`
 * itself); null for an absolute path, a `..` segment, a missing folder or one that escapes.
 */
export async function projectFolder(root: string, localPath: string): Promise<string | null> {
  if (
    localPath.length === 0 ||
    localPath.includes("\0") ||
    isAbsolute(localPath) ||
    localPath.split(/[\\/]/).includes("..")
  ) {
    return null;
  }
  try {
    const real = await realpath(resolve(root, localPath));
    if (real !== root && !isStrictlyInside(root, real)) return null;
    return (await stat(real)).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

/**
 * The skill's SKILL.md: the brand's own skill first (`brands/<slug>/skills/<name>` for a project
 * under `brands/<slug>/`), then the shared one (`skills/<name>`). Null when neither exists or the
 * folder leaves the workspace.
 */
export async function findChatSkill(
  root: string,
  name: string,
  localPath: string | null,
): Promise<ChatSkill | null> {
  if (!SKILL_NAME_RE.test(name)) return null;
  const brand = /^brands\/([a-z0-9][a-z0-9._-]*)\//.exec(localPath ?? "")?.[1];
  const candidates = [
    ...(brand === undefined ? [] : [join(root, "brands", brand, "skills", name)]),
    join(root, "skills", name),
  ];
  for (const candidate of candidates) {
    try {
      const dir = await realpath(candidate);
      if (!isStrictlyInside(root, dir)) continue;
      const text = await readFile(join(dir, "SKILL.md"), "utf8");
      const truncated = text.length > MAX_CHAT_SKILL_CHARS;
      return {
        name,
        dir,
        text: truncated ? text.slice(0, MAX_CHAT_SKILL_CHARS) : text,
        truncated,
      };
    } catch {}
  }
  return null;
}

/**
 * What a shell session's commands may not name: the agent's state directory (the device token,
 * the outbox, the journal) and the personal token folder `~/.config/loomcast`, as written and
 * with symlinks resolved, in absolute and `~/` form.
 */
export async function deniedShellPaths(agentHome: string, home: string): Promise<string[]> {
  const dirs = [agentHome, join(home, ".config", "loomcast")];
  const paths = new Set<string>();
  for (const dir of dirs) {
    const forms = [dir];
    try {
      forms.push(await realpath(dir));
    } catch {}
    for (const form of forms) {
      paths.add(form);
      if (form.startsWith(`${home}/`)) paths.add(`~${form.slice(home.length)}`);
    }
  }
  return [...paths];
}
