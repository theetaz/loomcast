/** What a key does in a player. */
export type PlayerKeyAction =
  | { type: "toggle" }
  | { type: "seekBy"; ms: number }
  | { type: "frame"; direction: -1 | 1 }
  | { type: "marker"; direction: -1 | 1 }
  | { type: "loop" }
  | { type: "mute" }
  | { type: "fullscreen" };

type KeyInput = Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey">;

/** The shortcuts, for `aria-keyshortcuts` and hints. */
export const PLAYER_SHORTCUTS = {
  toggle: "Space k",
  frame: ", .",
  marker: "[ ]",
  loop: "l",
  mute: "m",
  fullscreen: "f",
} as const;

/**
 * The action for a key pressed with focus in a player, or null. Any key with ⌘, Ctrl or Alt is
 * left alone; Shift only changes the arrows' step (5 s instead of 1 s).
 */
export function playerKeyAction(event: KeyInput): PlayerKeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const step = event.shiftKey ? 5000 : 1000;
    return { type: "seekBy", ms: event.key === "ArrowLeft" ? -step : step };
  }
  if (event.shiftKey) return null;
  switch (event.key) {
    case " ":
    case "k":
      return { type: "toggle" };
    case ",":
      return { type: "frame", direction: -1 };
    case ".":
      return { type: "frame", direction: 1 };
    case "[":
      return { type: "marker", direction: -1 };
    case "]":
      return { type: "marker", direction: 1 };
    case "l":
      return { type: "loop" };
    case "m":
      return { type: "mute" };
    case "f":
      return { type: "fullscreen" };
    default:
      return null;
  }
}

/** Fields where a key types text instead of driving the player. */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !["button", "checkbox", "radio", "range", "submit", "reset"].includes(target.type);
  }
  return false;
}
