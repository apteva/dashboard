import { tr } from "./systemText";
import { useState } from "react";
import type { System } from "./systemTypes";
import { Field, Section, grid, button, muted } from "./SystemFields";
import { availableKey } from "./SystemFields";

import type { SpecialistRequest } from "../../api";
export function SpecialistProposal({
  doc,
  busy,
  save,
}: {
  doc: System;
  busy: boolean;
  save: (agent: SpecialistRequest, reason: string) => Promise<boolean>;
}) {
  const agents = Object.keys(doc.agents ?? {});
  const allowed = doc.evolution?.allowed_changes;
  const permits = (kind: string) => !doc.evolution?.protected?.includes(kind) && (!allowed?.length || allowed.includes(kind));
  const blocked = !permits("create_agent") || doc.evolution?.protected?.includes("communication") || doc.policies?.max_creation_depth === 0;
  const parents = blocked ? [] : agents.filter((k) => {
    const rule = doc.agents[k].creation;
    return !rule || (rule.max_children > 0 && (rule.allow_generated || rule.templates?.length));
  });
  const [instructions, setInstructions] = useState("");
  const [guidance, setGuidance] = useState("");
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState("");
  const [selected, select] = useState("");
  const [name, rename] = useState("");
  const [template, pick] = useState("");
  const [reason, write] = useState("");
  const parent = parents.includes(selected) ? selected : parents[0];
  if (!parent)
    return agents.length ? (
      <Section title="Propose a specialist">
        <p className={muted}>
          {blocked ? tr("Project policy blocks specialist creation or delegation. Review Settings → Agent system.")
            : tr("No parent can propose a specialist. Review the agents’ Communication settings.")}
        </p>
      </Section>
    ) : null;
  const rule = doc.agents[parent].creation;
  const templates = rule ? rule.templates ?? [] : Object.keys(doc.templates ?? {});
  const options = !rule || rule.allow_generated ? [...templates, "@custom"] : templates;
  const role = options.includes(template) ? template : options[0];
  const custom = role === "@custom";
  const canEdit = permits("instructions");
  const mode = doc.evolution?.verification?.mode;
  const canTest = (mode === "simulated" || mode === "sandbox") && !doc.evolution?.protected?.includes("scenarios");
  const ready = name.trim() && reason.trim() && (custom ? instructions.trim() : role);
  const tests = Object.keys(doc.scenarios ?? {}).length;
  const limit = doc.policies?.max_agents;
  return (
    <Section title="Propose a specialist">
      <p className={muted}>
        {doc.evolution?.mode === "manual" ? tr("Only operators can submit drafts in manual mode.")
          : tr("You can also ask the parent agent or Helper to design and propose this role.")}{" "}{tr("Verification uses the saved scenarios. Deployment adds the delegation route and leaves the new specialist stopped.")}
      </p>
      {!tests ? (
        <p className={muted}>{tr("Save a scenario first to verify the proposal.")}</p>
      ) : limit !== undefined && agents.length >= limit ? (
        <p className={muted}>{tr("The team has reached its limit of {{n}} agents.", { n: limit })}</p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ready || busy) return;
            if (
              await save(
                {
                  parent, name: name.trim(), key: availableKey(name, agents, "specialist"),
                  ...(custom ? { instructions: instructions.trim() } : { template: role }),
                  ...(canEdit && guidance.trim() ? { delegation_instructions: guidance.trim() } : {}),
                  ...(canTest && message.trim() ? { handoff_message: message.trim(), expected_reply: reply.trim() || undefined } : {}),
                },
                reason.trim(),
              )
            ) {
              setGuidance("");
              setMessage("");
              setReply("");
              setInstructions("");
              rename("");
              write("");
            }
          }}
        >
          <fieldset disabled={busy} className={grid}>
            <Field
              label="Parent agent"
              value={parent}
              options={parents}
              labels={Object.fromEntries(parents.map((k) => [k, doc.agents[k].name || k]))}
              onChange={(k) => {
                setGuidance("");
                setMessage("");
                setReply("");
                setInstructions("");
                select(k);
                pick("");
              }}
            />
            <Field label="Specialist template" value={role} options={options} labels={{ "@custom": tr("Custom instructions") }} onChange={pick} />
            <Field label="Specialist name" value={name} onChange={rename} />
          </fieldset>
          {custom ? (
            <Field label="Specialist instructions" multi value={instructions} onChange={setInstructions} />
          ) : <p className={muted}>{doc.templates?.[role]?.instructions}</p>}
          {canEdit && (
            <Field label="Add to parent instructions (optional)" multi value={guidance} onChange={setGuidance}
              placeholder="When should the parent delegate, and how should it use the reply?" />
          )}
          {canTest && (
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Handoff test message (optional)" value={message} onChange={setMessage} placeholder="A request that requires this specialist" />
              {message.trim() && <Field label="Final reply must contain (optional)" value={reply} onChange={setReply} />}
            </div>
          )}
          <Field label="Why add this specialist?" value={reason} onChange={write} />
          <button className={button} disabled={busy || !ready}>
            {tr("Submit specialist proposal")}
          </button>
        </form>
      )}
    </Section>
  );
}
