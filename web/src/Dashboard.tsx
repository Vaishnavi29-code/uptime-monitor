import { useCallback, useEffect, useState } from "react";
import { listMonitors } from "./api";
import type { Monitor } from "./api";
import MonitorDetail from "./MonitorDetail";
import MonitorForm from "./MonitorForm";
import StatusPill from "./StatusPill";
import { hostOf, messageOf } from "./util";

interface Props {
  onLogout: () => void;
}

export default function Dashboard({ onLogout }: Props) {
  const [monitors, setMonitors] = useState<Monitor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setMonitors(await listMonitors());
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const selected = monitors?.find((m) => m.id === selectedId) ?? null;

  return (
    <div className="layout">
      <header className="row between">
        <h1>Uptime Monitor</h1>
        <button type="button" className="secondary" onClick={onLogout}>
          Log out
        </button>
      </header>

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      <div className="columns">
        <aside>
          <button
            type="button"
            onClick={() => {
              setAdding(true);
              setSelectedId(null);
            }}
          >
            Add monitor
          </button>

          {monitors === null && !error && <p className="muted">Loading...</p>}
          {monitors?.length === 0 && (
            <p className="muted">No monitors yet. Add your first one.</p>
          )}

          <ul className="list">
            {monitors?.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  className={`item ${m.id === selectedId ? "active" : ""}`}
                  onClick={() => {
                    setSelectedId(m.id);
                    setAdding(false);
                  }}
                >
                  <span>
                    <b>{m.name}</b>
                    <span className="muted small"> {hostOf(m.url)}</span>
                  </span>
                  <StatusPill state={m.state} paused={!m.is_active} />
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <div>
          {adding && (
            <MonitorForm
              onCancel={() => setAdding(false)}
              onCreated={(created) => {
                setAdding(false);
                setSelectedId(created.id);
                void refresh();
              }}
            />
          )}
          {!adding && selected && (
            <MonitorDetail
              key={selected.id}
              monitor={selected}
              onChanged={() => void refresh()}
              onDeleted={() => {
                setSelectedId(null);
                void refresh();
              }}
            />
          )}
          {!adding && !selected && monitors && monitors.length > 0 && (
            <p className="muted">Select a monitor to see its history.</p>
          )}
        </div>
      </div>
    </div>
  );
}