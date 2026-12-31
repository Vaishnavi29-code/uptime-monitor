import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  deleteMonitor,
  getToken,
  listMonitors,
  login,
  setToken,
  setUnauthorizedHandler,
} from "./api";

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  localStorage.clear();
  setUnauthorizedHandler(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api client", () => {
  it("sends the bearer token when logged in", async () => {
    setToken("abc");
    const fetchMock = mockFetch(200, []);
    await listMonitors();
    const init = fetchMock.mock.calls[0][1] as { headers: Record<string, string> };
    expect(init.headers.Authorization).toBe("Bearer abc");
  });

  it("stores the token after login and does not send an old one", async () => {
    setToken("old");
    const fetchMock = mockFetch(200, { token: "new-token" });
    await login("a@test.com", "password123");
    const init = fetchMock.mock.calls[0][1] as { headers: Record<string, string> };
    expect(init.headers.Authorization).toBeUndefined();
    expect(getToken()).toBe("new-token");
  });

  it("throws an ApiError carrying the server message", async () => {
    mockFetch(400, { error: "Invalid input" });
    await expect(listMonitors()).rejects.toMatchObject({
      status: 400,
      message: "Invalid input",
    });
  });

  it("clears the token and notifies the app on a 401", async () => {
    setToken("expired");
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    mockFetch(401, { error: "Invalid token" });
    await expect(listMonitors()).rejects.toBeInstanceOf(ApiError);
    expect(getToken()).toBeNull();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does not log out on a failed login", async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    mockFetch(401, { error: "Wrong email or password" });
    await expect(login("a@test.com", "wrongpassword")).rejects.toMatchObject({
      message: "Wrong email or password",
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("reports a network failure as status 0", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("failed")));
    await expect(listMonitors()).rejects.toMatchObject({
      status: 0,
      message: "Cannot reach the server",
    });
  });

  it("handles an empty 204 response", async () => {
    setToken("abc");
    mockFetch(204, null);
    await expect(deleteMonitor("5")).resolves.toBeUndefined();
  });
});