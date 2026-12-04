/**
 * APIs jsdom lacks that Radix, the sidebar and the players call: `matchMedia` (a desktop
 * pointer, light scheme, wide viewport), `ResizeObserver`, pointer capture and media playback.
 */
export function installBrowserStubs() {
  window.matchMedia = (query: string) =>
    ({
      media: query,
      matches: query.includes("hover: hover") || query.includes("pointer: fine"),
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;

  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  // Sonner's toasts capture the pointer on press; without these a click on a toast's action throws.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  window.scrollTo = () => {};
  stubMediaPlayback();
}

const pausedState = new WeakMap<HTMLMediaElement, boolean>();

/**
 * jsdom has no media playback: `play()` and `pause()` are not implemented and `paused` never
 * changes. These flip `paused` and fire `play`, `playing` and `pause` like a browser, so players
 * can be driven in tests. Time does not advance on its own: a test sets `currentTime` and fires
 * `timeupdate`.
 */
function stubMediaPlayback() {
  Object.defineProperty(HTMLMediaElement.prototype, "paused", {
    configurable: true,
    get(this: HTMLMediaElement) {
      return pausedState.get(this) ?? true;
    },
  });
  HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    if (this.paused) {
      pausedState.set(this, false);
      this.dispatchEvent(new Event("play"));
      this.dispatchEvent(new Event("playing"));
    }
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function pause(this: HTMLMediaElement) {
    if (this.paused) return;
    pausedState.set(this, true);
    this.dispatchEvent(new Event("pause"));
  };
  HTMLMediaElement.prototype.load = function load() {};
}
