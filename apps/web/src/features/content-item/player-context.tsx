import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReelPlayerHandle } from "@/features/player/ReelPlayer";
import { type Scene, sceneAt } from "@/features/player/scenes";

/** The stage player as the tabs see it. */
export interface ItemPlayer {
  /** False without a render: the tabs hide their play controls and keep the times. */
  available: boolean;
  /** The stage player has mounted, so its calls take effect. */
  ready: boolean;
  /** The stage player; its calls do nothing until it has mounted. */
  handle: ReelPlayerHandle;
  scenes: readonly Scene[];
  /** The index of the scene under the playhead, or -1. Re-renders only when it changes. */
  useActiveScene(): number;
  /** The index of the range under the playhead (`startMs <= ms < endMs`), or -1. */
  useIndexAt(ranges: readonly { startMs: number; endMs: number }[]): number;
  /** Whether the stage is playing. Re-renders only when that changes. */
  usePlaying(): boolean;
  /** The time, read when called. */
  currentMs(): number;
}

const noop = () => {};

const IDLE: ItemPlayer = {
  available: false,
  ready: false,
  handle: {
    play: noop,
    pause: noop,
    toggle: noop,
    seek: noop,
    playRange: noop,
    clearRange: noop,
    currentMs: () => 0,
    isPlaying: () => false,
    subscribe: () => noop,
    focus: noop,
  },
  scenes: [],
  useActiveScene: () => -1,
  useIndexAt: () => -1,
  usePlaying: () => false,
  currentMs: () => 0,
};

const ItemPlayerContext = createContext<ItemPlayer>(IDLE);

/**
 * Holds the stage player and the scenes of the version on show, for the Storyboard and Script
 * tabs. `bind` is the stage player's `ref`: the context changes when the player mounts, so the
 * tabs' subscriptions follow it.
 */
export function useItemPlayerState(
  scenes: readonly Scene[],
  available: boolean,
): { value: ItemPlayer; bind: (handle: ReelPlayerHandle | null) => void } {
  const [player, setPlayer] = useState<ReelPlayerHandle | null>(null);
  const bind = useCallback((handle: ReelPlayerHandle | null) => setPlayer(handle), []);

  const value = useMemo<ItemPlayer>(() => {
    if (!available) return { ...IDLE, scenes };
    const subscribe = (onChange: () => void) => player?.subscribe(onChange) ?? noop;
    const currentMs = () => player?.currentMs() ?? 0;
    return {
      available: true,
      ready: player !== null,
      handle: player ?? IDLE.handle,
      scenes,
      currentMs,
      // Hooks by design: each is called at the top of a component that reads the context.
      useActiveScene: () =>
        useSyncExternalStore(
          subscribe,
          () => sceneAt(scenes, currentMs()),
          () => -1,
        ),
      useIndexAt: (ranges) =>
        useSyncExternalStore(
          subscribe,
          () => sceneAt(ranges, currentMs()),
          () => -1,
        ),
      usePlaying: () =>
        useSyncExternalStore(
          subscribe,
          () => player?.isPlaying() ?? false,
          () => false,
        ),
    };
  }, [available, player, scenes]);

  return { value, bind };
}

export function ItemPlayerProvider({
  value,
  children,
}: {
  value: ItemPlayer;
  children: ReactNode;
}) {
  return <ItemPlayerContext.Provider value={value}>{children}</ItemPlayerContext.Provider>;
}

/** The stage player and the scenes, inside the video page. */
export function useItemPlayer(): ItemPlayer {
  return useContext(ItemPlayerContext);
}
