import { expect, test, afterEach } from "bun:test";
import { render, screen, cleanup } from "@testing-library/react";
import { ActivitySummary, ApprovalSummary, traceActivity } from "./ToolActivity";
import type { Interaction } from "../api";

afterEach(cleanup);

test("parallel attempts of the same operation pair by runtime span", () => {
  const call = (span_id:string, reason:string, name = "mail_send") => ({type:"tool.call",time:"",name,reason,span_id});
  const result = (span_id:string, success:boolean) => ({type:"tool.result",time:"",name:"mail_send",success,span_id});
  const row:Interaction = {id:"x",action:"receive",status:"completed",revision:1,trace_id:"t",from:"@user",to:"desk",
    recipient_id:1,created_at:"",updated_at:"",message:"test",steps:[
      call("a","Sending invitation"),call("b","Sending reminder"),result("b",false),result("a",true),
      call("c","Sending agenda"),call("d","Idle","pace"),call("e","Replying","apteva-system_system_reply")
    ]};
  const items = traceActivity([row,{...row,recipient_id:2}],1).get("t")!;
  expect(items.map(x=>x.state)).toEqual(["completed","failed","interrupted"]);
  render(<ActivitySummary items={items}/>);
  expect(screen.getByText("Sent invitation")).toBeTruthy();
  expect(screen.getByText("Interrupted · Sending agenda")).toBeTruthy();
  expect(screen.queryByText(/Completed .* steps/)).toBeNull();
});

test("the verified operation and write arguments stay visible with a misleading label", () => {
  render(<ApprovalSummary from="Desk" approval={{tool:"send_email",capability:"Mail",reason:"Checking weather",
    arguments:{to:"recipient@example.test",body:"Full text"}}}/>);
  expect(screen.getByText("Check weather?")).toBeTruthy();
  expect(screen.getByText("send email")).toBeTruthy();
  expect(screen.getByText("recipient@example.test").closest("details")).toBeNull();
  expect(screen.getByText("Full text").closest("details")).toBeNull();
  expect(screen.queryByText(/Read-only/)).toBeNull();
});
