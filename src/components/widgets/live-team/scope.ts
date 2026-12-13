import type { Member, Signal, Station } from "./activity";

export function clusters(members: Member[], stations: Station[], projects: Map<string, string>, recent: Signal[]) {
  const rows = new Map(
    [...projects].map(([id, name]) => [id, { id, name, agents: 0, apps: 0, latest: undefined as Signal | undefined }]),
  );
  for (const m of members) {
    const row = rows.get(m.resource?.ref.projectId || "");
    if (row) row.agents++;
  }
  for (const s of stations) {
    const row = rows.get(s.resource?.ref.projectId || "");
    if (row) row.apps++;
  }
  for (const e of recent) {
    const row = rows.get(e.project || "");
    if (row && !row.latest) row.latest = e;
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export function pageOf<T extends { key: string }>(all: T[], page: number, size: number, pinned: Set<string>) {
  const pages = Math.max(1, Math.ceil(all.length / size));
  const index = Math.max(0, Math.min(pages - 1, page));
  const rows = all.slice(index * size, (index + 1) * size);
  const extra = all.filter((x) => pinned.has(x.key) && !rows.includes(x));
  return { rows: [...rows, ...extra], index, pages };
}
export function visibleTeam(
  team: Member[],
  apps: Station[],
  project: string,
  query: string,
  page: number,
  appPage: number,
  flights: Signal[],
  compact: boolean,
) {
  const needle = query.trim().toLowerCase();
  const matches = (s: string) => s.toLowerCase().includes(needle);
  const links = new Set(apps.filter((s) => matches(s.name)).map((s) => s.key));
  const candidates = team.filter(
    (m) =>
      (!project || m.resource?.ref.projectId === project) &&
      (!needle || matches(m.name + " " + m.role + " " + m.status) || m.links.some((k) => links.has(k))),
  );
  const pinned = new Set(
    flights.flatMap((s) => [s.from, s.to, s.where, s.also?.from, s.also?.to]).filter((x): x is string => !!x),
  );
  const agents = pageOf(candidates, page, compact ? 48 : 24, pinned);
  const attached = new Set(agents.rows.flatMap((m) => m.links));
  const stations = apps.filter((s) => {
    const id = s.resource?.ref.projectId;
    if (
      project &&
      (id
        ? id !== project
        : !attached.has(s.key) && !flights.some((e) => e.project === project && (e.to === s.key || e.from === s.key)))
    )
      return false;
    return !needle || matches(s.name) || attached.has(s.key) || pinned.has(s.key);
  });
  stations.sort((a, b) => Number(attached.has(b.key)) - Number(attached.has(a.key)));
  return { agents, apps: pageOf(stations, appPage, compact ? 36 : 18, pinned), total: candidates.length };
}
