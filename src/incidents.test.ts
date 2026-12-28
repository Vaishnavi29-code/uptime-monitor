import { nextState } from "./incidents";

test("a success marks the monitor up and resets failures", () => {
  expect(nextState("unknown", 0, true)).toEqual({
    state: "up",
    consecutiveFailures: 0,
    openIncident: false,
    closeIncident: false,
  });
});

test("failures below the threshold keep the current state", () => {
  const t = nextState("up", 1, false, 3);
  expect(t.state).toBe("up");
  expect(t.consecutiveFailures).toBe(2);
  expect(t.openIncident).toBe(false);
});

test("the failure that reaches the threshold marks the monitor down and opens an incident", () => {
  const t = nextState("up", 2, false, 3);
  expect(t.state).toBe("down");
  expect(t.consecutiveFailures).toBe(3);
  expect(t.openIncident).toBe(true);
});

test("an unknown monitor can go down too", () => {
  expect(nextState("unknown", 2, false, 3).openIncident).toBe(true);
});

test("more failures while down do not open another incident", () => {
  const t = nextState("down", 3, false, 3);
  expect(t.state).toBe("down");
  expect(t.consecutiveFailures).toBe(4);
  expect(t.openIncident).toBe(false);
});

test("a success while down closes the incident", () => {
  const t = nextState("down", 5, true);
  expect(t.state).toBe("up");
  expect(t.consecutiveFailures).toBe(0);
  expect(t.closeIncident).toBe(true);
});

test("a success while up closes nothing", () => {
  expect(nextState("up", 0, true).closeIncident).toBe(false);
});

test("an intermittent failure does not accumulate across a success", () => {
  let t = nextState("up", 0, false, 3);
  t = nextState(t.state, t.consecutiveFailures, false, 3);
  t = nextState(t.state, t.consecutiveFailures, true, 3);
  t = nextState(t.state, t.consecutiveFailures, false, 3);
  expect(t.state).toBe("up");
  expect(t.consecutiveFailures).toBe(1);
});