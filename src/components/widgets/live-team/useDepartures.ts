import { useEffect, useLayoutEffect, useState } from "react";
import type { Member, Station } from "./activity";

// Retain the last visible slot only when the agent left the underlying roster.
// Paging, filtering and replay can all hide agents without removing them.
export function useDepartures(rows: Member[], roster: Member[], view: string, live: boolean, apps: Station[]) {
  const enabled = live && !document.hidden && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const scope = enabled ? view : "";
  const [previous, remember] = useState({ scope, rows, stations: apps });
  const leaving = new Set<string>();
  const displayed = rows.slice();
  if (enabled && scope === previous.scope) {
    const present = new Set(roster.map(m => m.key));
    previous.rows.forEach((m, index) => {
      if (present.has(m.key)) return;
      leaving.add(m.key);
      displayed.splice(index, 0, m);
    });
  }

  // The last attached agent can take a shared app out of scope. Keep its
  // column in place until the card inside it has finished fading.
  const stations = leaving.size ? previous.stations : apps;
  const stationKeys = JSON.stringify(stations.map(s => s.key));

  // Keep the original order through overlapping exits, including a quick restore.
  const signature = JSON.stringify(displayed.map(m => [m.key, m.name, m.links, m.runtime, m.mode, m.role]));
  useLayoutEffect(() => {
    remember({ scope, rows: displayed, stations });
  }, [scope, signature, stationKeys]);

  function finish(key: string) {
    remember(old => ({ ...old, rows: old.rows.filter(m => m.key !== key) }));
  }

  // A hidden tab or a custom stylesheet can suppress animationend.
  const pending = JSON.stringify([...leaving]);
  useEffect(() => {
    if (!leaving.size) return;
    const timeout = window.setTimeout(() => {
      remember(old => ({ ...old, rows: old.rows.filter(m => !leaving.has(m.key)) }));
    }, 1000);
    return () => window.clearTimeout(timeout);
  }, [pending, scope]);

  return { displayed, stations, leaving, finish };
}
