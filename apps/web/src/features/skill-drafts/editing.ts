import {
  isSkillPath,
  SKILL_MANIFEST_PATH,
  SKILL_MAX_FILES,
  type SkillFile,
} from "@loomcast/contracts";
import { isMarkdownPath, sortSkillFiles } from "@/features/skills/queries";

/** Every skill keeps these two files; they can be edited but not renamed or deleted. */
export const REQUIRED_SKILL_FILES = ["SKILL.md", SKILL_MANIFEST_PATH] as const;

export function isRequiredSkillFile(path: string): boolean {
  return (REQUIRED_SKILL_FILES as readonly string[]).includes(path);
}

/** Whether the working files differ from the saved ones: a file added, removed, renamed or edited. */
export function isDirty(files: readonly SkillFile[], saved: readonly SkillFile[]): boolean {
  if (files.length !== saved.length) return true;
  const byPath = new Map(saved.map((file) => [file.path, file.content]));
  return files.some((file) => byPath.get(file.path) !== file.content);
}

/** The paths of working files that are new or edited since the last save (the files list dots them). */
export function changedPaths(
  files: readonly SkillFile[],
  saved: readonly SkillFile[],
): Set<string> {
  const byPath = new Map(saved.map((file) => [file.path, file.content]));
  return new Set(files.filter((file) => byPath.get(file.path) !== file.content).map((f) => f.path));
}

/** Why `path` cannot be a new name for a file (`except` is the file being renamed), or null. */
export function filePathProblem(
  path: string,
  files: readonly SkillFile[],
  except: string | null = null,
): string | null {
  if (path === "") return "Name the file.";
  if (!isSkillPath(path)) {
    return "Use a relative path of letters, digits, dots, dashes and slashes, such as templates/hook.md.";
  }
  const taken = files.some(
    (file) => file.path !== except && file.path.toLowerCase() === path.toLowerCase(),
  );
  if (taken) return "A file has this path already.";
  if (except === null && files.length >= SKILL_MAX_FILES) {
    return `A skill holds at most ${SKILL_MAX_FILES} files.`;
  }
  return null;
}

export function addFile(files: readonly SkillFile[], path: string): SkillFile[] {
  return sortSkillFiles([...files, { path, content: isMarkdownPath(path) ? `# ${path}\n` : "" }]);
}

export function renameFile(files: readonly SkillFile[], from: string, to: string): SkillFile[] {
  return sortSkillFiles(files.map((file) => (file.path === from ? { ...file, path: to } : file)));
}

export function deleteFile(files: readonly SkillFile[], path: string): SkillFile[] {
  return files.filter((file) => file.path !== path);
}

export function editFile(files: readonly SkillFile[], path: string, content: string): SkillFile[] {
  return files.map((file) => (file.path === path ? { ...file, content } : file));
}
