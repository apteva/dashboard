import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { projectSystems as api, type Agent } from "../../api";
import { AssistantConversation } from "./AssistantConversation";
const saved={...api};
beforeEach(()=>{
  api.runtime=mock(async()=>({enabled:false,revision:0,relationships:null}));
  api.interactions=mock(async()=>({interactions:[]}));
  api.conversations=mock(async()=>[]);
  api.receive=mock(async()=>({})) as unknown as typeof api.receive;
});
afterEach(()=>{cleanup();Object.assign(api,saved)});
const agent={id:1,kind:"platform_helper",name:"Apteva Helper",status:"running"} as Agent;
const request={id:"idea",agentId:1,projectId:"p",text:"A new idea"};
const panel=(r?:typeof request)=><MemoryRouter><AssistantConversation projectId="p" agent={agent} draftRequest={r}/></MemoryRouter>;
test("inserts a suggestion once without losing or sending the draft",async()=>{
 const v=render(panel());
 const input=await screen.findByLabelText("Message Apteva Helper") as HTMLTextAreaElement;
 fireEvent.change(input,{target:{value:"Existing draft"}});
 v.rerender(panel(request));
 v.rerender(panel({...request}));
 expect(input.value).toBe("Existing draft\nA new idea");
 expect(api.receive).not.toHaveBeenCalled();
});
test("ignores other projects and agents",async()=>{
 const v=render(panel({...request,projectId:"other"}));
 const input=await screen.findByLabelText("Message Apteva Helper") as HTMLTextAreaElement;
 v.rerender(panel({...request,agentId:2}));
 expect(input.value).toBe("");
});
