import { tr } from "./systemText";
import type { SystemPreview } from "../../api";

const actions: Record<string, string> = { create: "Add", update: "Update" };

function Value({ value }: { value: unknown }) {
  if (value == null) return <>—</>;
  if (typeof value === "boolean") return <>{value ? tr("Yes") : tr("No")}</>;
  if (typeof value !== "object")
    return <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{String(value) || "—"}</span>;
  if (Array.isArray(value))
    return value.length ? (
      <ul className="list-disc ml-4 space-y-1">
        {value.map((item, i) => (
          <li key={i}>
            <Value value={item} />
          </li>
        ))}
      </ul>
    ) : (
      <>{tr("None")}</>
    );
  return (
    <dl className="border-l border-border pl-3 space-y-2">
      {Object.entries(value).map(([k, v]) => (
        <div key={k}>
          <dt className="font-medium text-text break-words first-letter:uppercase">{k.replaceAll("_", " ")}</dt>
          <dd className="text-text-muted">
            <Value value={v} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function SystemChanges({ changes }: { changes: SystemPreview["changes"] }) {
  return (
    <>
      {changes.map((item, i) => {
        const sides = item.action === "create" ? ["after" as const] : ["before" as const, "after" as const];
        return (
          <details key={i} className="rounded border border-border">
            <summary className="cursor-pointer p-2 break-words">
              <span className="text-accent">{tr(actions[item.action] ?? item.action)}</span> <strong>{item.target}</strong>{" "}
              <span className="text-text-muted">{item.fields?.join(", ").replaceAll("_", " ")}</span>
            </summary>
            <div
              className={
                "grid gap-3 p-3 border-t border-border text-xs " + (sides.length === 2 ? "sm:grid-cols-2" : "")
              }
            >
              {sides.map((side) => (
                <div key={side} className="min-w-0">
                  <div className="mb-2 font-bold">{side === "before" ? tr("Current") : tr("Proposed")}</div>
                  <Value value={item[side]} />
                </div>
              ))}
            </div>
          </details>
        );
      })}
    </>
  );
}
