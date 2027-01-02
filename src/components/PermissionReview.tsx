import { useState } from "react";
import type { ToolReview } from "../pages/settings/systemTypes";

const field = "max-w-full min-w-0 rounded-md border border-border bg-bg-input px-2 py-1.5 text-sm";
export function ReviewFields({
  value,
  tools,
  agents,
  update,
  locked = false,
}: {
  value?: ToolReview;
  tools?: string[];
  agents: Record<string, string>;
  update: (r: ToolReview) => void;
  locked?: boolean;
}) {
  const r = value || {};
  const [tool, setTool] = useState("");
  const [argument, setArgument] = useState("");
  const [input, setInput] = useState("");
  const [effect, setEffect] = useState<"deny" | "ask">("deny");
  const [error, setError] = useState("");
  const toolField = (name: string, selected: string, set: (v: string) => void) =>
    tools?.length ? (
      <select className={field} aria-label={name} value={selected} onChange={(e) => set(e.target.value)}>
        <option value="">Choose tool</option>
        {tools.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
    ) : (
      <input
        className={field}
        aria-label={name}
        placeholder="Tool name"
        value={selected}
        onChange={(e) => set(e.target.value)}
      />
    );
  function add() {
    try {
      const value = JSON.stringify(JSON.parse(input));
      update({
        ...r,
        conditions: [...(r.conditions || []), { tool, argument: argument.trim(), effect, value }],
      });
      setArgument("");
      setInput("");
      setError("");
    } catch {
      setError('Enter a JSON value, for example "Paris" or 42.');
    }
  }
  return (
    <div className="space-y-2 text-sm">
      <label className="flex flex-wrap justify-between gap-2">
        Approval preset
        <select
          className={field}
          value={r.mode || ""}
          onChange={(e) => {
            const mode = e.target.value as ToolReview["mode"];
            update({
              ...r,
              mode,
              remembered: mode === "learn" ? r.remembered : undefined,
              advisory: r.reviewer && mode !== "learn" ? true : r.advisory,
            });
          }}
        >
          {!r.mode && <option value="">Use access rules</option>}
          <option value="autonomous">Autonomous · Use access rules</option>
          <option value="cautious">Cautious · Ask before changes</option>
          <option value="learn">Learn · Ask before first use</option>
        </select>
      </label>
      {locked ? (
        <p className="text-xs text-yellow">
          The all-tools rule takes priority. A specific Allow cannot override it.
        </p>
      ) : (
        r.mode === "learn" && (
          <p className="text-xs">
            You can remember approved reads. Changes require approval every time. Leaving Learn removes saved
            permissions.
          </p>
        )
      )}
      <label className="flex flex-wrap justify-between gap-2">
        Reviewer
        <select
          className={field}
          value={r.reviewer || ""}
          onChange={(e) =>
            update({
              ...r,
              reviewer: e.target.value || undefined,
              review_tool: undefined,
              advisory: e.target.value ? true : undefined,
            })
          }
        >
          <option value="">Human only</option>
          {Object.entries(agents).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {r.reviewer && (
        <div className="flex flex-wrap gap-2">
          {toolField("Tool for reviewer", r.review_tool || "", (review_tool) =>
            update({ ...r, review_tool }),
          )}
          <select
            aria-label="Reviewer authority"
            className={field}
            value={r.advisory ? "advice" : "decide"}
            onChange={(e) => update({ ...r, advisory: e.target.value === "advice" })}
          >
            <option value="advice">Recommend to person</option>
            <option value="decide" disabled={locked || r.mode !== "learn"}>
              Decide one eligible read
            </option>
          </select>
          <p className="text-xs">
            This agent receives the tool and arguments. Mandatory approvals stay with a person. After 10
            minutes only a person can decide.
          </p>
        </div>
      )}
      <details>
        <summary className="cursor-pointer">Argument rules · {r.conditions?.length || 0}</summary>
        {r.conditions?.map((c, i) => (
          <div key={i} className="my-2 flex flex-wrap gap-2 break-all">
            {c.tool} · {c.argument} = {c.value} · {c.effect}
            <button
              type="button"
              className="text-accent"
              onClick={() => update({ ...r, conditions: r.conditions?.filter((_, j) => i !== j) })}
            >
              Remove
            </button>
          </div>
        ))}
        <p className="my-2 text-xs">
          Match an exact argument value. Use public values only. Rules are visible in project history.
        </p>
        <div className="flex flex-wrap gap-2">
          {toolField("Restricted tool", tool, setTool)}
          <input
            className={field}
            aria-label="Argument"
            placeholder="Argument"
            value={argument}
            onChange={(e) => setArgument(e.target.value)}
          />
          <input
            className={field}
            aria-label="JSON value"
            placeholder='JSON value, e.g. "Paris"'
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <select
            className={field}
            aria-label="Argument policy"
            value={effect}
            onChange={(e) => setEffect(e.target.value as typeof effect)}
          >
            <option value="deny">Deny</option>
            <option value="ask">Ask every time</option>
          </select>
          <button
            type="button"
            className="text-accent disabled:opacity-50"
            disabled={!tool || !argument.trim() || !input}
            onClick={add}
          >
            Add rule
          </button>
        </div>
        {error && (
          <p role="alert" className="text-red">
            {error}
          </p>
        )}
      </details>
      {!!r.remembered?.length && (
        <div className="space-y-2">
          <strong>Remembered permissions</strong>
          {r.remembered.map((g, i) => (
            <div key={g.approval} className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-xs">
              <div className="min-w-0 flex-1 break-words">
                <strong title={g.tool}>{g.tool.replaceAll("_", " ")}</strong>
                <div className="text-text-muted">
                  {g.arguments ? "Same arguments" : "Any arguments"} · {" "}
                  {g.thread ? "One conversation" : g.expires ?
                    (Date.parse(g.expires) <= Date.now() ? "Expired " : "Until ") + new Date(g.expires).toLocaleString()
                    : "Project until revoked"}
                </div>
              </div>
              <button
                type="button"
                className="min-h-10 px-2 text-accent hover:underline"
                onClick={() => update({ ...r, remembered: r.remembered?.filter((_, j) => j !== i) })}
              >
                Revoke
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
