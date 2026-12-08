// A repeating timer that only does work while the tab is on screen.
//
// A hidden tab keeps every setInterval running, so ten background tabs make
// ten times the requests of the one tab being looked at. setVisibleInterval
// skips its ticks while the tab is hidden and, when the tab is shown again,
// runs the callback once straight away if a tick was skipped, so what the user
// comes back to is current.

type Handle = ReturnType<typeof setInterval>;

const listeners = new Map<Handle, () => void>();

function tabHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

export interface VisibleIntervalOptions {
  /** Run the callback when the tab is shown again after a skipped tick.
   *  Default true. Pass false when the caller already refreshes on
   *  visibilitychange itself. */
  catchUp?: boolean;
}

export function setVisibleInterval(
  fn: () => void,
  ms: number,
  options: VisibleIntervalOptions = {},
): Handle {
  let missed = false;
  const handle = setInterval(() => {
    if (tabHidden()) {
      missed = true;
      return;
    }
    fn();
  }, ms);
  if (options.catchUp !== false && typeof document !== "undefined") {
    const onVisibility = () => {
      if (document.hidden || !missed) return;
      missed = false;
      fn();
    };
    document.addEventListener("visibilitychange", onVisibility);
    listeners.set(handle, onVisibility);
  }
  return handle;
}

/** Stops a timer from setVisibleInterval. Safe for plain setInterval handles
 *  and for undefined. */
export function clearVisibleInterval(handle: Handle | number | undefined | null): void {
  if (handle === undefined || handle === null) return;
  const onVisibility = listeners.get(handle as Handle);
  if (onVisibility) {
    document.removeEventListener("visibilitychange", onVisibility);
    listeners.delete(handle as Handle);
  }
  clearInterval(handle as Handle);
}
