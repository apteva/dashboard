import { ReviewFields } from "./PermissionReview";
import { useEffect, useRef, useState } from "react";
import { apps, instances, mcpServers, projectSystems, type AccessEdit, type ConnectionInfo, type SystemPreview } from "../api";
import type { Binding, PermissionSet, System } from "../pages/settings/systemTypes";

export type AccessResource = Binding & { id: number };
export function connectionResource(c: ConnectionInfo): AccessResource {
  return { type: "connection", id: c.id, name: c.name, service: c.app_slug, scope: c.project_id ? "project" : "global" };
}

type Member = { id: number; name: string; attached: boolean; mode?: "learn" | "autonomous" | "cautious"; policy?: PermissionSet };
type Rule = NonNullable<AccessEdit["rules"]>[number];
type State = { agents:Record<string,number>; revision: number; members: Member[]; tools: string[]; permissions: string[]; people: string[]; available: boolean };
const field = "rounded-md border border-border bg-bg-input px-2 py-1.5 text-sm min-w-0 max-w-full";
function ResourceRules({ permissions, rules, change }: {
  permissions: string[];
  rules: Rule[];
  change: (permission: string, resource: string, effect: Rule["effect"]) => void;
}) {
  const [permission, setPermission] = useState(permissions[0] || "");
  const [resource, setResource] = useState("");
  const [effect, setEffect] = useState<Rule["effect"]>("deny");
  const effective = new Map<string, Rule>();
  for (const rule of rules) {
    if (rule.permission !== "tool") effective.set(JSON.stringify([rule.permission, rule.resource]), rule);
  }
  if (!permissions.length && !effective.size) return null;
  return <div className="space-y-2 border-t border-border pt-2">
    <strong>App resource rules</strong>
    {Array.from(effective).map(([key, r]) => r.effect !== "inherit" && (
      <div key={key} className="flex flex-wrap gap-2 break-all">
        {r.permission} · {r.resource} · {r.effect}
        <button type="button" className="text-accent" onClick={()=>change(r.permission, r.resource, "inherit")}>Remove</button>
      </div>
    ))}
    {permissions.length > 0 && <div className="flex flex-wrap items-center gap-2">
      <select aria-label="App permission" className={field} value={permission} onChange={e=>setPermission(e.target.value)}>
        {permissions.map(k=><option key={k}>{k}</option>)}
      </select>
      <input className={field} placeholder="Resource or *" aria-label="App resource" value={resource} onChange={e=>setResource(e.target.value)} />
      <select className={field} aria-label="Rule effect" value={effect} onChange={e=>setEffect(e.target.value as Rule["effect"])}>
        <option value="deny">Deny</option><option value="ask">Ask</option><option value="allow">Allow</option>
      </select>
      <button type="button" disabled={!resource.trim()} className="text-accent disabled:opacity-50" onClick={()=>{
        change(permission, resource.trim(), effect);
        setResource("");
      }}>Set rule</button>
    </div>}
  </div>;
}

const primary = "rounded-lg bg-accent px-3 py-2 text-sm font-bold text-bg disabled:opacity-50";

async function loadAccess(pid: string, r: AccessResource, agentId?: number): Promise<State> {
  const [snapshot, agents] = await Promise.all([projectSystems.get(pid), instances.list(pid, {omit:["directive"]})]);
  const d = snapshot.definition as unknown as System;
  const keys = Object.entries(d.bindings?.capabilities || {}).filter(([,b]) =>
    b.type === r.type && b.name === r.name && (b.scope || "project") === r.scope && b.service === r.service);
  const members: Member[] = [];
  for (const [key, id] of Object.entries(snapshot.agent_ids || {})) {
    const row = agents.find(a => a.id === id);
    if (!row || (agentId && agentId !== id)) continue;
    const agent = d.agents[key];
    const binding = keys.find(([k]) => agent?.capabilities?.includes(k))?.[0];
    members.push({id, name: row.name, attached: !!binding, mode:agent?.mode,
      policy: binding ? agent.permissions?.[binding] : undefined});
  }
  let tools: string[] = [], permissions: string[] = [], available = true;
  if (r.type === "app") {
    const catalog = await apps.permissions(r.id);
    tools = (catalog.tools || []).map(t => t.name);
    permissions = (catalog.permissions || []).map(p => p.name);
  } else {
    const bridge = (await mcpServers.list(pid)).find(m => m.connection_id === r.id && m.source === "local");
    available = !!bridge;
    if (bridge) {
      const info = await mcpServers.tools(bridge.id);
      tools = (info.tools || []).filter(t => !info.allowed_tools?.length || info.allowed_tools.includes(t.name)).map(t => t.name);
    }
  }
  return { agents:snapshot.agent_ids || {},revision: snapshot.revision, members, tools, permissions, available, people: Object.keys(d.people || {}) };
}

export function AgentAccess({projectId, resource, agentId, onSaved, onClose, onDirty, onBusy, settingsVersion}: {
  projectId: string; resource: AccessResource; agentId?: number; onSaved?: () => void; onClose?: () => void;
  settingsVersion?: number;
  onDirty?: (changed: boolean) => void; onBusy?: (busy: boolean) => void;
}) {
  const [state,setState] = useState<State>();
  const [reload,setReload] = useState(0);
  const [edits,setEdits] = useState<Record<number,AccessEdit>>({});
  const [preview,setPreview] = useState<SystemPreview>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [saved,setSaved] = useState(false);
  const lastVersion = useRef(settingsVersion);
  const [notice, setNotice] = useState("");
  const {type,id,name,service,scope} = resource;
  useEffect(() => {
    let live = true;
    // A save in a sibling tab can invalidate the reviewed system revision.
    // Keep an edit only when the underlying access and eligible targets still match.
    const retain = settingsVersion !== lastVersion.current && state && Object.keys(edits).length;
    lastVersion.current = settingsVersion;
    setState(undefined);
    setPreview(undefined);
    setNotice("");
    if (!retain) setEdits({});
    loadAccess(projectId,{type,id,name,service,scope},agentId).then(s => {
      if (!live) return;
      if (retain) {
        if (JSON.stringify({...state, revision:s.revision}) === JSON.stringify(s)) {
          setNotice("Agent settings changed. Review access again before applying.");
        } else {
          setEdits({});
          setNotice("Access settings changed. Check the latest settings and make your changes again.");
        }
      }
      setState(s);
    })
      .catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  },[projectId,type,id,name,service,scope,agentId,reload,settingsVersion]);

  function update(m: Member, delta?: Partial<AccessEdit>) {
    setError(""); setSaved(false);
    const next = {...edits};
    if (!delta) delete next[m.id];
    else next[m.id] = {agent_id:m.id, ...(type === "app" ? {install_id:id} : {connection_id:id}),
      ...(delta.remove || edits[m.id]?.remove ? {} : edits[m.id]), ...delta};
    setEdits(next);
  }
  const access = Object.values(edits);
  useEffect(() => onDirty?.(access.length > 0), [access.length, onDirty]);
  useEffect(() => onBusy?.(busy), [busy, onBusy]);
  async function submit() {
    if (!state || busy) return;
    const input = {access,base:state.revision};
    const issues: string[] = [];
    setBusy(true); setError(""); setNotice("");
    try {
      if (!preview) {
        const plan = await projectSystems.preview(projectId,input);
        if (!plan.problems?.length && !plan.changes?.length) throw new Error("Access is already up to date.");
        setPreview(plan);
        return;
      }
      const result = await projectSystems.apply(projectId,input,preview);
      issues.push(...(result.warnings ?? []));
      setSaved(true);
    } catch (e: any) {
      issues.push(e.message);
    } finally {
      if (preview) { setReload(n => n+1); onSaved?.(); }
      setError(issues.join(" ")); setBusy(false);
    }
  }

  return <section className="space-y-4 text-sm">
    <h3 className="font-bold text-base">Agent access · {name}</h3>
    <p className="text-text-muted">Choose who can use these tools. Changes apply to running agents without restarting them.</p>
    {notice && <p role="status">{notice}</p>}
    {saved && <p role="status">Agent access saved.</p>}
    {error && <p role="alert" className="text-red break-words">{error} <button type="button" disabled={busy} onClick={() => {setError(""); setReload(n=>n+1);}}>Reload</button></p>}
    {!state && !error && <p>Loading access…</p>}
    {state && !state.available && <p>Choose Select tools from the connection menu to expose tools before assigning agents.</p>}
    {state?.available && <>
      {!state.members.length && <p className="text-text-muted">No eligible agents in this project yet.</p>}
      <fieldset disabled={busy || !!preview} className="space-y-2 min-w-0">
        {state.members.map(m => {
          const edit = edits[m.id];
          const locked = ["ask","deny"].includes((edit?.rules || []).find(r=>r.permission==="tool"&&r.resource==="*")?.effect || m.policy?.rules?.find(r=>r.permission==="tool"&&r.resource==="*")?.effect || "inherit");
          const checked = edit ? !edit.remove : m.attached;
          const rules = [...(m.policy?.rules || []), ...(edit?.rules || [])];
          const effect = (permission:string, resource:string) => rules.filter(r => r.permission === permission && r.resource === resource).at(-1)?.effect || "inherit";
          function change(permission:string,resource:string,value:Rule["effect"]) {
            const remaining = (edit?.rules || []).filter(r => r.permission !== permission || r.resource !== resource);
            update(m,{rules:[...remaining,{permission,resource,effect:value}]});
          }
          return <div key={m.id} className="border border-border rounded-lg p-3 space-y-3">
            <label className="flex items-center gap-2 font-medium cursor-pointer">
              <input type="checkbox" className="accent-accent" checked={checked} onChange={e => update(m,e.target.checked === m.attached ? undefined : {remove:!e.target.checked, review:e.target.checked && m.mode && m.mode!=="autonomous"?{mode:m.mode}:undefined})}/>
              {m.name}
            </label>
            {checked && <>
              <label className="flex flex-wrap gap-2 items-center justify-between">All tools
                <select className={field} value={effect("tool","*")} onChange={e=>change("tool","*",e.target.value as Rule["effect"])}>
                  <option value="inherit">Use default</option><option value="ask">Ask before every call</option><option value="deny">Block all calls</option>
                  {effect("tool","*")==="allow" && <option value="allow">Allow</option>}
                </select>
              </label>
              <ReviewFields tools={state.tools} value={edit?.review||m.policy?.review} locked={locked}
                agents={Object.fromEntries(Object.entries(state.agents).filter(([,id])=>id!==m.id).map(([k])=>[k,k]))}
                update={review=>update(m,{review})}/>
              <details className="text-text-muted">
                <summary className="cursor-pointer">Tool permissions and approver</summary>
                <div className="space-y-2 mt-3">
                  <label className="flex justify-between gap-2 flex-wrap">Default
                    <select className={field} value={edit?.default || m.policy?.default || "allow"} onChange={e=>update(m,{default:e.target.value as AccessEdit["default"]})}>
                      <option value="allow">Allow</option><option value="ask">Ask before changes</option><option value="deny">Deny</option>
                    </select>
                  </label>
                  <label className="flex justify-between gap-2 flex-wrap">Approver
                    <select className={field} value={edit?.approver || m.policy?.approver || "@owner"} onChange={e=>update(m,{approver:e.target.value})}>
                      <option value="@owner">Owner</option>{state.people.map(k=><option key={k} value={"@"+k}>{k}</option>)}
                    </select>
                  </label>
                  {Array.from(new Set([...state.tools,...rules.filter(r=>r.permission==="tool"&&r.resource!=="*").map(r=>r.resource)])).map(t=>
                    <label className="flex justify-between gap-2 flex-wrap break-all items-center" key={t}>{t}
                      <select className={field} value={effect("tool",t)} onChange={e=>change("tool",t,e.target.value as Rule["effect"])}>
                        <option value="inherit">Inherit</option><option value="ask">Ask</option><option value="deny">Deny</option><option disabled={locked} value="allow">Allow</option>
                      </select>
                    </label>)}
                  {type === "app" && <ResourceRules permissions={state.permissions} rules={rules} change={change} />}
                  <p>Denials take priority over approval rules. Asking before changes skips read-only tools.</p>
                </div>
              </details>
            </>}
          </div>;
        })}
      </fieldset>
    </>}
    {preview && <div className="space-y-2">
      {(preview.changes || []).map((c,i)=><p key={i}>{c.action} {c.target} · {c.fields?.join(", ")}</p>)}
      {preview.warnings?.map(w=><p key={w} className="text-text-muted">{w}</p>)}
      {preview.problems?.map(w=><p key={w} className="text-red">{w}</p>)}
      {!preview.can_apply && <p>Only a project owner can apply these changes.</p>}
    </div>}
    <div className={onDirty ? "sticky bottom-0 flex flex-wrap justify-end gap-3 border-t border-border bg-bg-card py-3" : "flex flex-wrap justify-end gap-3"}>
      {onClose && <button type="button" disabled={busy} onClick={onClose}>Done</button>}
      {preview && <button type="button" disabled={busy} onClick={()=>setPreview(undefined)}>Edit</button>}
      {state && !!access.length && <button type="button" className={primary} disabled={busy || !!preview && (!preview.can_apply || !!preview.problems?.length || !preview.changes?.length)} onClick={submit}>
        {busy ? "Working…" : !preview ? "Review access" : "Apply access"}
      </button>}
    </div>
  </section>;
}
