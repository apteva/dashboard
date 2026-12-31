import { expect, test } from "bun:test";
import type { Interaction } from "../../api";
import { chatTiming } from "./chatTiming";

const at = (seconds: number) => new Date(1700000000000 + seconds * 1000).toISOString();
const step = (type: string, span_id: string, time: number) => ({type, span_id, time: at(time)});
const input: Interaction = {
  id: "in", trace_id: "one", status: "pending", lifecycle: "event.active",
  action: "receive", revision: 1, from: "@user", to: "planner", message: "Help", created_at: at(0), updated_at: "",
  steps: [
    step("llm.request.started", "first", 2),
    step("llm.request.finished", "first", 5),
    step("tool.execution.started", "ask", 5),
    step("tool.execution.finished", "ask", 8),
    step("llm.request.started", "cleanup", 9),
    step("llm.request.finished", "cleanup", 62),
  ],
};
const question = {...input, id:"q", action:"request", from:"planner", to:"@owner", created_at:at(6), steps:[]};
const answer = {...input, id:"a", action:"reply", from:"@owner", created_at:at(60), steps:[
  step("llm.request.started", "next", 61),
]};
const reply = {...question, id:"out", action:"reply", to:"@user", created_at:at(180)};

test("the question cuts off the old execution even if it is still running when the answer arrives", () => {
  const waiting = chatTiming(input, [input, question]);
  expect(waiting.model).toBeUndefined();
  expect(waiting.active).toBe(4000);
  const resumed = chatTiming(input, [input, question, answer]);
  expect(resumed.model).toBe(Date.parse(at(61)));
  expect(resumed.tools.size).toBe(0);
});

test("approval wait, queue time and retry backoff are excluded, parallel spans count once", () => {
  const lookup = {...answer, steps: [
    ...answer.steps,
    step("llm.request.finished", "next", 64),
    step("tool.execution.started", "held", 64),
    step("tool.execution.finished", "held", 65),
  ]};
  const approval = {...question, id:"approval", created_at:at(65)};
  const decision = {...answer, id:"decision", created_at:at(150), steps:[
    step("tool.execution.started", "lookup", 152),
    step("tool.execution.started", "parallel", 153),
    step("tool.execution.finished", "lookup", 155),
    step("tool.execution.finished", "parallel", 156),
    step("llm.request.started", "retry", 160),
    step("llm.request.finished", "retry", 162),
    step("llm.request.started", "final", 176),
    step("llm.request.finished", "final", 179),
  ]};
  const rows = [input, question, lookup, approval, decision, reply];
  expect(chatTiming(input, rows, reply)).toMatchObject({active:17000, total:180000, model:undefined});
});

test("tool and model identifiers are scoped separately and interrupted spans stay stopped", () => {
  const row = {...input, steps:[
    step("llm.request.started", "same", 1),
    step("tool.execution.started", "same", 2),
    step("llm.request.finished", "same", 3),
  ]};
  const timing = chatTiming(row,[row]);
  expect(timing.model).toBeUndefined();
  expect(timing.tools.get("same")).toBe(Date.parse(at(2)));
  expect(chatTiming(row,[{...row, lifecycle:"event.error"}]).tools.size).toBe(0);
});

test("missing and truncated telemetry never substitutes wall time for active time", () => {
  for (const steps of [[], [step("timing.truncated","",2), ...(input.steps ?? [])]]) {
    const row = {...input, steps};
    expect(chatTiming(row,[row,reply],reply)).toMatchObject({active:undefined,total:180000,model:undefined});
  }
});

test("work excludes user waits and unrelated assignments in the same trace",async()=>{
 const {workActivity}=await import("../InteractionTrace")
 const rows=[input,question,{...answer,steps:[...answer.steps,step("llm.request.finished","next",65)]}].map(x=>({...x,work_id:"job"}))
 expect(workActivity([...rows,{...input,work_id:"other"}],"job")).toBe(8000)
 expect(workActivity(rows.slice(1),"job")).toBeUndefined()
})
