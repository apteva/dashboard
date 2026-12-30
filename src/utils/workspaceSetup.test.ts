import { afterEach, expect, mock, test } from "bun:test";
import { platformHelper, type WorkspaceSetupDraft } from "../api";
import { openWorkspaceHelper } from "./workspaceSetup";
const saved={...platformHelper};
afterEach(()=>{Object.assign(platformHelper,saved)});
const open=()=>openWorkspaceHelper(1,"p",{} as WorkspaceSetupDraft);
test("resumes workspace setup in the user's native Helper",async()=>{
 platformHelper.ensureDefault=mock(async()=>({activated:true,provider_configured:true,state:"running",agent:{id:7}})) as unknown as typeof platformHelper.ensureDefault;
 expect((await open()).helper).toMatchObject({id:7,project_id:"p"});
});
test("resuming setup respects the user's Helper opt-out",async()=>{
 platformHelper.ensureDefault=mock(async()=>({activated:false,provider_configured:true,state:"inactive" as const}));
 platformHelper.activate=mock(async()=>{throw Error("unexpected activation")});
 await expect(open()).rejects.toThrow("Enable Apteva Helper");
 expect(platformHelper.activate).not.toHaveBeenCalled();
});
