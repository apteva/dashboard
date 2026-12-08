import { afterEach, beforeEach, expect, test } from "bun:test";
import { clearVisibleInterval, setVisibleInterval } from "./visibleInterval";

let hidden = false;
const original = Object.getOwnPropertyDescriptor(document, "hidden");

function show(visible: boolean) {
  hidden = !visible;
  document.dispatchEvent(new Event("visibilitychange"));
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});

afterEach(() => {
  if (original) Object.defineProperty(document, "hidden", original);
  else delete (document as any).hidden;
});

test("runs while the tab is shown", async () => {
  let calls = 0;
  const timer = setVisibleInterval(() => calls++, 10);
  await wait(45);
  clearVisibleInterval(timer);
  expect(calls).toBeGreaterThanOrEqual(2);
});

test("does nothing while hidden, then runs once when shown", async () => {
  let calls = 0;
  const timer = setVisibleInterval(() => calls++, 10);
  show(false);
  await wait(45);
  expect(calls).toBe(0);
  show(true);
  expect(calls).toBe(1);
  clearVisibleInterval(timer);
});

test("does not run on show when no tick was skipped", () => {
  let calls = 0;
  const timer = setVisibleInterval(() => calls++, 10_000);
  show(false);
  show(true);
  expect(calls).toBe(0);
  clearVisibleInterval(timer);
});

test("catchUp false leaves the show to the caller", async () => {
  let calls = 0;
  const timer = setVisibleInterval(() => calls++, 10, { catchUp: false });
  show(false);
  await wait(35);
  show(true);
  expect(calls).toBe(0);
  clearVisibleInterval(timer);
});

test("a cleared timer no longer runs, on a tick or on show", async () => {
  let calls = 0;
  const timer = setVisibleInterval(() => calls++, 10);
  show(false);
  await wait(25);
  clearVisibleInterval(timer);
  show(true);
  await wait(25);
  expect(calls).toBe(0);
});

test("clearing a plain timer or nothing is safe", () => {
  const plain = setInterval(() => {}, 10_000);
  clearVisibleInterval(plain);
  clearVisibleInterval(undefined);
  clearVisibleInterval(null);
});
