import { useEffect, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { deleteMonitor, getChecks, getIncidents, updateMonitor } from "./api";
import type { Check, Incident, Monitor } from "./api";
import StatusPill from "./StatusPill";
import { formatDuration, formatTime, hostOf, messageOf } from "./util";

interface Props {
  monitor: Monitor;
  onChanged: () => void;
  onDeleted: () => void;
}

export default function MonitorDetail({ monitor, onChanged, onDeleted }: Props) {
  const [checks, setChecks] = useState<Check[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = monitor.id;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [c, i] = await Promise.all([getChecks(id, 100), getIncidents(id)]);
        if (!cancelled) {
          setChecks(c);
          setIncidents(i);
        }
      } catch (err) {
        if (!cancelled) setError(messageOf(err));
      }
    }
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [id]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const okChecks = checks.filter((c) => c.ok);
  const uptime = checks.length
    ? Math.round((okChecks.length / checks.length) * 1000) / 10
    : null;
  const avgMs = okChecks.length
    ? Math.round(okChecks.reduce((sum, c) => sum + c.response_ms, 0) / okChecks.length)
    : null;

  // Oldest first for the chart; failed checks are gaps in the line.
  const points = [...checks].reverse().map((c) => ({
    time: new Date(c.checked_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    ms: c.ok ? c.response_ms : null,
  }));

  return (
    <section className="card">
      <div className="row between">
        <div>
          <h2>{monitor.name}</h2>
          <p className="muted">{hostOf(monitor.url)}</p>
        </div>
        <StatusPill state={monitor.state} paused={!monitor.is_active} />
      </div>

      <div className="stats">
        <div>
          <b>{uptime === null ? "n/a" : `${uptime}%`}</b>
          <span>Uptime, last {checks.length || 100} checks</span>
        </div>
        <div>
          <b>{avgMs === null ? "n/a" : `${avgMs} ms`}</b>
          <span>Average response time</span>
        </div>
        <div>
          <b>{checks[0] ? formatTime(checks[0].checked_at) : "never"}</b>
          <span>Last checked</span>
        </div>
      </div>

      <h3>Response time</h3>
      {points.length === 0 ? (
        <p className="muted">No checks yet. The first one runs shortly after the worker starts.</p>
      ) : (
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={points}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis dataKey="time" minTickGap={30} />
            <YAxis unit=" ms" width={70} />
            <Tooltip />
            <Line
              type="monotone"
              dataKey="ms"
              name="Response"
              stroke="#1a7f37"
              dot={false}
              connectNulls={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      )}

      <h3>Incidents</h3>
      {incidents.length === 0 ? (
        <p className="muted">No incidents recorded.</p>
      ) : (
        <ul>
          {incidents.map((inc) => (
            <li key={inc.id}>
              {formatTime(inc.started_at)} -{" "}
              {inc.resolved_at
                ? `Resolved after ${formatDuration(inc.started_at, inc.resolved_at)}`
                : "Ongoing"}
              {inc.cause ? ` (${inc.cause})` : ""}
            </li>
          ))}
        </ul>
      )}

      <p className="muted small">
        Checks every {Math.round(monitor.interval_seconds / 60)} min, expects HTTP{" "}
        {monitor.expected_status}. Goes down after 3 consecutive failures.
      </p>

      {monitor.is_public && (
        <p>
          <a href={`/s/${monitor.slug}`} target="_blank" rel="noreferrer">
            Open public status page
          </a>
        </p>
      )}

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      <div className="row">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            act(async () => {
              await updateMonitor(id, { is_active: !monitor.is_active });
              onChanged();
            })
          }
        >
          {monitor.is_active ? "Pause" : "Resume"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            act(async () => {
              await updateMonitor(id, { is_public: !monitor.is_public });
              onChanged();
            })
          }
        >
          {monitor.is_public ? "Make private" : "Make public"}
        </button>
        <button
          type="button"
          className="danger"
          disabled={busy}
          onClick={() => {
            if (!window.confirm(`Delete "${monitor.name}" and all its history?`)) return;
            void act(async () => {
              await deleteMonitor(id);
              onDeleted();
            });
          }}
        >
          Delete
        </button>
      </div>
    </section>
  );
}