interface Props {
  state: "unknown" | "up" | "down";
  paused: boolean;
}

export default function StatusPill({ state, paused }: Props) {
  let cls = "unknown";
  let label = "No data yet";
  if (paused) {
    cls = "paused";
    label = "Paused";
  } else if (state === "up") {
    cls = "up";
    label = "Operational";
  } else if (state === "down") {
    cls = "down";
    label = "Down";
  }
  return <span className={`pill ${cls}`}>{label}</span>;
}