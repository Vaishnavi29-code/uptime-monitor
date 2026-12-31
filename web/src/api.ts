const TOKEN_KEY = "uptime_token";

export interface Monitor {
  id: string; // Postgres bigint arrives as a string
  name: string;
  url: string;
  interval_seconds: number;
  expected_status: number;
  timeout_ms: number;
  state: "unknown" | "up" | "down";
  consecutive_failures: number;
  is_active: boolean;
  is_public: boolean;
  slug: string;
  created_at: string;
}

export interface Check {
  id: string;
  status_code: number | null;
  response_ms: number;
  ok: boolean;
  error: string | null;
  checked_at: string;
}

export interface Incident {
  id: string;
  started_at: string;
  resolved_at: string | null;
  cause: string | null;
}

export interface NewMonitor {
  name: string;
  url: string;
  interval_seconds: number;
  expected_status: number;
  is_public: boolean;
}

export type MonitorPatch = Partial<
  Pick<
    Monitor,
    | "name"
    | "url"
    | "interval_seconds"
    | "expected_status"
    | "timeout_ms"
    | "is_active"
    | "is_public"
  >
>;

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Storage can be unavailable (private mode, blocked cookies), so never let it throw.
export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* ignore */
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  auth?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = options.auth === false ? null : getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(path, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Cannot reach the server");
  }

  if (res.status === 204) return undefined as T;

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }

  if (!res.ok) {
    const message =
      (data as { error?: string } | null)?.error ?? `Request failed (${res.status})`;
    // An expired or invalid token: forget it and send the user back to the login screen.
    if (res.status === 401 && token) {
      clearToken();
      onUnauthorized?.();
    }
    throw new ApiError(res.status, message);
  }
  return data as T;
}

export async function login(email: string, password: string): Promise<void> {
  const r = await request<{ token: string }>("/auth/login", {
    method: "POST",
    body: { email, password },
    auth: false,
  });
  setToken(r.token);
}

export async function register(email: string, password: string): Promise<void> {
  const r = await request<{ token: string }>("/auth/register", {
    method: "POST",
    body: { email, password },
    auth: false,
  });
  setToken(r.token);
}

export const listMonitors = () => request<Monitor[]>("/monitors");

export const createMonitor = (input: NewMonitor) =>
  request<Monitor>("/monitors", { method: "POST", body: input });

export const updateMonitor = (id: string, patch: MonitorPatch) =>
  request<Monitor>(`/monitors/${encodeURIComponent(id)}`, { method: "PATCH", body: patch });

export const deleteMonitor = (id: string) =>
  request<void>(`/monitors/${encodeURIComponent(id)}`, { method: "DELETE" });

export const getChecks = (id: string, limit = 100) =>
  request<Check[]>(`/monitors/${encodeURIComponent(id)}/checks?limit=${limit}`);

export const getIncidents = (id: string) =>
  request<Incident[]>(`/monitors/${encodeURIComponent(id)}/incidents`);