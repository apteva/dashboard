import { afterEach, beforeEach, expect, test } from "bun:test";
import { resetProjectChangesForTest, subscribeProjectChanges } from "./projectChanges";

class FakeEventSource {
  static CLOSED = 2;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    sources.push(this);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(topic: string) {
    this.onmessage?.({ data: JSON.stringify({ topic }) });
  }
  fail(closed: boolean) {
    this.readyState = closed ? 2 : 0;
    this.onerror?.();
  }
}

let sources: FakeEventSource[] = [];
let hidden = false;
const realEventSource = (globalThis as any).EventSource;
const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, "hidden");

function show(visible: boolean) {
  hidden = !visible;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  sources = [];
  hidden = false;
  (globalThis as any).EventSource = FakeEventSource;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});

afterEach(() => {
  resetProjectChangesForTest();
  (globalThis as any).EventSource = realEventSource;
  if (hiddenDescriptor) Object.defineProperty(document, "hidden", hiddenDescriptor);
  else delete (document as any).hidden;
});

test("one stream per project, and each topic reaches its own subscribers", () => {
  let agents = 0;
  let apps = 0;
  const offAgents = subscribeProjectChanges("p1", "agents", () => agents++);
  const offApps = subscribeProjectChanges("p1", "apps", () => apps++);
  expect(sources.length).toBe(1);
  expect(sources[0].url).toBe("/api/changes/stream?project_id=p1");
  sources[0].open();
  expect([agents, apps]).toEqual([0, 0]); // the caller did its own first load
  sources[0].send("agents");
  expect([agents, apps]).toEqual([1, 0]);
  sources[0].send("apps");
  sources[0].send("something-else");
  expect([agents, apps]).toEqual([1, 1]);
  offAgents();
  expect(sources[0].closed).toBe(false);
  offApps();
  expect(sources[0].closed).toBe(true);
});

test("projects do not share a stream", () => {
  let one = 0;
  let two = 0;
  subscribeProjectChanges("p1", "agents", () => one++);
  subscribeProjectChanges("p2", "agents", () => two++);
  expect(sources.length).toBe(2);
  sources[1].open();
  sources[1].send("agents");
  expect([one, two]).toEqual([0, 1]);
});

test("a hidden tab closes the stream; showing it re-reads once and reopens", () => {
  let calls = 0;
  subscribeProjectChanges("p1", "apps", () => calls++);
  sources[0].open();
  show(false);
  expect(sources[0].closed).toBe(true);
  expect(calls).toBe(0);
  show(true);
  expect(calls).toBe(1);
  expect(sources.length).toBe(2);
  sources[1].open();
  expect(calls).toBe(1); // not a second time for the same return
});

test("a subscription made in a hidden tab opens no stream until shown", () => {
  hidden = true;
  let calls = 0;
  subscribeProjectChanges("p1", "agents", () => calls++);
  expect(sources.length).toBe(0);
  show(true);
  expect(sources.length).toBe(1);
  expect(calls).toBe(1);
});

test("after a dropped connection the next open re-reads everything", () => {
  let agents = 0;
  let apps = 0;
  subscribeProjectChanges("p1", "agents", () => agents++);
  subscribeProjectChanges("p1", "apps", () => apps++);
  sources[0].open();
  sources[0].fail(false); // the browser reconnects by itself
  expect(sources.length).toBe(1);
  sources[0].open();
  expect([agents, apps]).toEqual([1, 1]);
});

test("a server without the stream leaves subscribers on the timer", () => {
  let calls = 0;
  subscribeProjectChanges("p1", "agents", () => calls++);
  sources[0].fail(true);
  expect(sources[0].closed).toBe(true);
  expect(sources.length).toBe(1); // retried later, not in a loop
  expect(calls).toBe(0);
});

test("an empty project id subscribes to nothing", () => {
  const off = subscribeProjectChanges("", "agents", () => {});
  expect(sources.length).toBe(0);
  off();
});
