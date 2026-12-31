import { useState } from "react";
import type { FormEvent } from "react";
import { createMonitor } from "./api";
import type { Monitor } from "./api";
import { messageOf } from "./util";

const INTERVALS: Array<[number, string]> = [
  [60, "1 minute"],
  [120, "2 minutes"],
  [300, "5 minutes"],
  [600, "10 minutes"],
  [1800, "30 minutes"],
  [3600, "1 hour"],
];

interface Props {
  onCreated: (monitor: Monitor) => void;
  onCancel: () => void;
}

export default function MonitorForm({ onCreated, onCancel }: Props) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [interval, setIntervalSeconds] = useState(300);
  const [expected, setExpected] = useState("200");
  const [isPublic, setIsPublic] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await createMonitor({
        name: name.trim(),
        url: url.trim(),
        interval_seconds: interval,
        expected_status: Number(expected),
        is_public: isPublic,
      });
      onCreated(created);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Add a monitor</h2>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
      </label>
      <label>
        URL
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://my-app.onrender.com"
          required
        />
      </label>
      <p className="muted small">Public http(s) addresses only. Internal addresses are rejected.</p>
      <label>
        Check every
        <select value={interval} onChange={(e) => setIntervalSeconds(Number(e.target.value))}>
          {INTERVALS.map(([seconds, label]) => (
            <option key={seconds} value={seconds}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Expected status code
        <input
          type="number"
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
          min={100}
          max={599}
          required
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
        Show a public status page
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" disabled={busy}>
          Add monitor
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}