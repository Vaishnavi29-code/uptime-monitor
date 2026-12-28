export type MonitorState = "unknown" | "up" | "down";

export const FAILURE_THRESHOLD = 3;

export interface Transition {
  state: MonitorState;
  consecutiveFailures: number;
  openIncident: boolean;
  closeIncident: boolean;
}

export function nextState(
  state: MonitorState,
  consecutiveFailures: number,
  ok: boolean,
  threshold: number = FAILURE_THRESHOLD
): Transition {
  if (ok) {
    return {
      state: "up",
      consecutiveFailures: 0,
      openIncident: false,
      closeIncident: state === "down",
    };
  }

  const failures = consecutiveFailures + 1;
  if (failures >= threshold && state !== "down") {
    return {
      state: "down",
      consecutiveFailures: failures,
      openIncident: true,
      closeIncident: false,
    };
  }

  return {
    state,
    consecutiveFailures: failures,
    openIncident: false,
    closeIncident: false,
  };
}