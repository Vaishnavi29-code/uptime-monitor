import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { checkUrl } from "./fetcher";
import { isBlockedIp } from "./ssrf";

let server: Server;
let port = 0;

// Fake DNS: public.test -> local test server, internal.test -> private address.
const deps = {
  resolve: async (host: string) => {
    if (host === "public.test") return [{ address: "127.0.0.1", family: 4 }];
    if (host === "internal.test") return [{ address: "10.0.0.5", family: 4 }];
    if (host === "mixed.test") {
      return [
        { address: "127.0.0.1", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ];
    }
    throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  },
  // Allow only our local test server, keep every other real rule.
  isBlocked: (ip: string) => ip !== "127.0.0.1" && isBlockedIp(ip),
};

beforeAll(async () => {
  server = createServer((req, res) => {
    switch (req.url) {
      case "/ok":
        res.writeHead(200).end("ok");
        break;
      case "/error":
        res.writeHead(500).end("boom");
        break;
      case "/to-ok":
        res.writeHead(302, { Location: "/ok" }).end();
        break;
      case "/to-internal":
        res
          .writeHead(302, { Location: `http://internal.test:${port}/secret` })
          .end();
        break;
      case "/loop":
        res.writeHead(302, { Location: "/loop" }).end();
        break;
      case "/slow":
        setTimeout(() => {
          res.writeHead(200).end("late");
        }, 1500).unref();
        break;
      default:
        res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const url = (path: string) => `http://public.test:${port}${path}`;

test("returns the status code of a reachable host", async () => {
  const result = await checkUrl(url("/ok"), {}, deps);
  expect(result.error).toBeNull();
  expect(result.statusCode).toBe(200);
  expect(result.responseMs).toBeGreaterThanOrEqual(0);
});

test("reports error status codes without treating them as failures to connect", async () => {
  const result = await checkUrl(url("/error"), {}, deps);
  expect(result.error).toBeNull();
  expect(result.statusCode).toBe(500);
});

test("follows a safe redirect", async () => {
  const result = await checkUrl(url("/to-ok"), {}, deps);
  expect(result.statusCode).toBe(200);
  expect(result.finalUrl).toContain("/ok");
});

test("blocks a redirect that points to an internal address", async () => {
  const result = await checkUrl(url("/to-internal"), {}, deps);
  expect(result.error).toBe("blocked_target");
  expect(result.statusCode).toBeNull();
});

test("stops after too many redirects", async () => {
  const result = await checkUrl(url("/loop"), { maxRedirects: 3 }, deps);
  expect(result.error).toBe("too_many_redirects");
});

test("times out on a slow server", async () => {
  const result = await checkUrl(url("/slow"), { timeoutMs: 300 }, deps);
  expect(result.error).toBe("timeout");
});

test("blocks a hostname that resolves to a private address", async () => {
  const result = await checkUrl(`http://internal.test:${port}/`, {}, deps);
  expect(result.error).toBe("blocked_target");
});

test("blocks a hostname with one public and one private address", async () => {
  const result = await checkUrl(`http://mixed.test:${port}/`, {}, deps);
  expect(result.error).toBe("blocked_target");
});

test("reports DNS failures", async () => {
  const result = await checkUrl(`http://nowhere.test:${port}/`, {}, deps);
  expect(result.error).toBe("dns_failed");
});

test("blocks literal internal addresses with the real rules", async () => {
  const targets = [
    "http://127.0.0.1:3000/",
    "http://localhost:3000/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://2130706433/",
    "http://0x7f.0.0.1/",
  ];
  for (const target of targets) {
    const result = await checkUrl(target);
    expect(result.error).toBe("blocked_target");
  }
});


test("reports a refused connection", async () => {
  const temp = createServer();
  await new Promise<void>((resolve) => temp.listen(0, "127.0.0.1", resolve));
  const closedPort = (temp.address() as AddressInfo).port;
  await new Promise<void>((resolve) => temp.close(() => resolve()));

  const result = await checkUrl(`http://public.test:${closedPort}/`, {}, deps);
  expect(result.error).toBe("connection_refused");
});