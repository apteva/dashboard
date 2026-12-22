import { tr } from "./systemText";
import { useState } from "react";
import { ScenarioEditor, SaveScenario } from "./SystemScenarios";
import { agentLabels } from "./ScenarioInputs";
import { Field, button, grid, muted, availableKey } from "./SystemFields";
import type { System, Scenario } from "./systemTypes";

export function scriptedCheck(
  from: string,
  to: string,
  message: string,
  reply: string,
  expected: string,
): Scenario {
  return {
    input: { agent: from, message },
    scope: { agents: to ? [from, to] : [from] },
    script: [
      ...(to
        ? [
            { agent: from, action: "delegate" as const, id: "handoff", to, message },
            { agent: to, action: "reply" as const, parent: "handoff", message: reply },
          ]
        : []),
      { agent: from, action: "reply", parent: "input", message: reply },
    ],
    expect: [
      ...(to
        ? [
            { agent_delegated: { from, to }, critical: true },
            { response_received: { from: to, to: from, contains: expected } },
          ]
        : []),
      { response_received: { from, to: "@operator", contains: expected }, critical: true },
      { edge: { count: 0 }, critical: true },
    ],
  };
}

export function ScenarioBuilder({
  initialAgent,
  doc,
  close,
  submit,
  projectId,
  ids,
  save,
  busy,
}: {
  initialAgent?: string;
  doc: System;
  close: () => void;
  submit: (draft: System, key: string) => void;
  projectId: string;
  ids?: Record<string, number>;
  save?: (key: string, c: Scenario, run: boolean) => void;
  busy: boolean;
}) {
  const people = Object.keys(doc.agents);
  const [c, set] = useState<Scenario>(() => {
    const agent = initialAgent || (people.length === 1 ? people[0] : "");
    return { ...scriptedCheck(agent, "", "", "", ""), scope: initialAgent ? { agents: [initialAgent] } : undefined, script: undefined };
  });
  const from = c.input.agent || "";
  const name = c.description ?? "";
  const key = availableKey(name, Object.keys(doc.scenarios ?? {}), "scenario");
  const targets = people.filter(
    (k) =>
      k !== from &&
      (doc.policies?.communication === "allow" || doc.agents[from]?.communication?.delegate?.includes(k)),
  );
  const [preset, pick] = useState("custom");
  const valid =
    !!name.trim() &&
    c.expect.length > 0 &&
    [c.input, ...(c.timeline ?? [])].every(
      (x) =>
        !!x.agent !== !!x.interface &&
        typeof x.payload !== "string" &&
        (!x.kind || ["message", "failure", "agent_message", "answer"].includes(x.kind)
          ? !!x.message?.trim()
          : !!x.topic?.trim()),
    );
  return (
    <fieldset disabled={busy} className="space-y-4 min-w-0">
      <div className="flex items-center justify-between">
        <strong>{tr("New scenario")}</strong>
        <button className={button} onClick={close}>
          {tr("Cancel")}
        </button>
      </div>
      <div className={grid}>
        <Field
          label="Scenario name"
          value={name}
          placeholder="Order lookup"
          onChange={(description) => set({ ...c, description })}
        />
        {from && preset === "custom" &&
          !c.input.message &&
          !c.input.kind &&
          !c.script?.length &&
          !c.timeline?.length &&
          !c.mocks &&
          c.expect.length === 2 && (
            <Field
              label="Optional example"
              value="custom"
              options={["custom", "reply", ...targets]}
              labels={{
                ...Object.fromEntries(targets.map((k) => [k, tr("Delegate to {{name}}", { name: agentLabels(doc)[k] })])),
                custom: tr("Start empty"),
                reply: tr("Scripted reply"),
              }}
              onChange={(v) => {
                if (v === "custom") return;
                pick(v);
                set({
                  ...scriptedCheck(
                    from,
                    v === "reply" ? "" : v,
                    "Check the order status.",
                    "Order shipped",
                    "shipped",
                  ),
                  description: name,
                });
              }}
            />
          )}
      </div>
      <p className={muted}>
        {tr("Choose an input and the results you expect. Leave scripted steps empty to test the real agent with mock tools.")}
      </p>
      <ScenarioEditor
        c={c}
        doc={doc}
        update={(patch) => set({ ...c, ...patch })}
        projectId={projectId}
        ids={ids}
        creating
      />
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <button
          className={button}
          disabled={!valid}
          onClick={() => submit({ ...doc, scenarios: { ...doc.scenarios, [key]: c } }, key)}
        >
          {tr("Keep draft")}
        </button>
        {save && <SaveScenario c={c} disabled={!valid} save={(run) => save(key, c, !!run)} />}
      </div>
    </fieldset>
  );
}
