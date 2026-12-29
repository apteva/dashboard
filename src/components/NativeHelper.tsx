import { useState } from "react";
import { instances, workspaceSetup, type SetupAdvice } from "../api";
import { Field, button } from "../pages/settings/SystemFields";
import { tr } from "../pages/settings/systemText";

// Helper drafts text only. Creation follows the same reviewed operator path as
// a manually configured agent. Never treat model output as grants or tools.
export function NativeHelper({project,finish,back}:{project:string;finish:(path:string)=>void;back:()=>void}) {
  const [goal,write]=useState("");
  const [draft,setDraft]=useState<SetupAdvice>();
  const [busy,lock]=useState(false);
  const [error,warn]=useState("");
  const [key]=useState(()=>crypto.getRandomValues(new Uint32Array(4)).join("-"));
  async function submit(create:boolean) {
    if(busy)return;
    warn("");lock(true);
    try {
      if(create && draft) {
        const agent=await instances.create(draft.name.trim(),draft.instructions.trim(),"cautious",project,true,{
          idempotencyKey:"native-setup-"+key,includeChannels:false,boundAppInstallIDs:[],boundConnectionIDs:[]
        });
        window.dispatchEvent(new Event("apteva:agents-changed"));
        finish("/conversations?"+new URLSearchParams({project,agent:String(agent.id)}));
      }else{
        setDraft(await workspaceSetup.advise(project,goal.trim(),draft));
        write("");
      }
    } catch(e){warn(e instanceof Error?e.message:String(e));}
    finally{lock(false);}
  }
  return <section className="m-auto w-full max-w-xl space-y-4 py-8">
    <button className={button} disabled={busy} onClick={back}>{tr("Setup options")}</button>
    <h1 className="text-2xl font-bold">Apteva Helper</h1>
    <p className="text-sm text-text-muted">{tr("Describe a job. Helper will draft an agent for this project without installing apps.")}</p>
    <fieldset disabled={busy} className="space-y-4">
      {draft && <div className="space-y-3 rounded-xl border border-border bg-bg-card p-4">
        <p className="whitespace-pre-wrap text-sm">{draft.answer}</p>
        <Field label="Agent name" value={draft.name} onChange={name=>setDraft({...draft,name})}/>
        <Field label="Instructions" multi value={draft.instructions} onChange={instructions=>setDraft({...draft,instructions})}/>
        <button className={button+" !bg-accent !text-bg"} disabled={!draft.name.trim()||!draft.instructions.trim()} onClick={()=>void submit(true)}>{tr("Create and start agent")}</button>
      </div>}
      <Field label={draft?"What should change?":"What should your agent do?"} multi value={goal} onChange={write}/>
      <button className={button} disabled={!goal.trim()} onClick={()=>void submit(false)}>{busy?tr("Working…"):tr("Ask Helper")}</button>
    </fieldset>
    {error && <p role="alert" className="text-sm text-red">{error}</p>}
  </section>;
}
