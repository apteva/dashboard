// HTTP/1.1 browsers typically allow six concurrent requests per origin.
// Deduplicate background feeds on that transport. Each tab still fetches
// its own authorized data. Only an invalidation passes between tabs.
export function limitedConnections() {
  const navigation = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  return navigation?.nextHopProtocol === "http/1.1" || navigation?.nextHopProtocol === "http/1.0";
}

export function sharedUpdates(
  scope: string,
  connect: (notify: () => void) => () => void,
  refresh: () => void,
): () => void {
  if (!limitedConnections()) return connect(() => {});
  if (!navigator.locks || typeof BroadcastChannel === "undefined") {
    // Older browsers and insecure LAN origins cannot elect a tab.
    refresh();
    const timer = window.setInterval(refresh, 10000);
    return () => window.clearInterval(timer);
  }
  const name = "apteva:updates:" + scope;
  const channel = new BroadcastChannel(name);
  const controller = new AbortController();
  const { signal } = controller;
  channel.onmessage = refresh;
  let stop: (() => void) | undefined;
  let release: (() => void) | undefined;
  const finished = new Promise<void>(resolve => { release = resolve; });
  void navigator.locks.request(name, { signal }, async () => {
    if (signal.aborted) return;
    stop = connect(() => channel.postMessage(null));
    await finished;
  }).catch(() => {
    if (!signal.aborted) stop = connect(() => {});
  });
  return () => {
    controller.abort();
    stop?.();
    release?.();
    channel.close();
  };
}
