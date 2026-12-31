import jwt from "jsonwebtoken";
import request from "supertest";
import { buildApp } from "./app";
import { config } from "./config";
import { pool } from "./db";
import { applySchedule, removeSchedule } from "./scheduler";

jest.mock("./scheduler", () => ({
  applySchedule: jest.fn(),
  removeSchedule: jest.fn(),
}));

const app = buildApp();
const stamp = Date.now();
const email = `api-${stamp}@test.com`;
const limitEmail = `api-limit-${stamp}@test.com`;
let token = "";
let userId = 0;

const auth = () => ({ Authorization: `Bearer ${token}` });
const subOf = (t: string) => Number((jwt.decode(t) as { sub: string }).sub);

async function createMonitor(extra: Record<string, unknown> = {}) {
  const res = await request(app)
    .post("/monitors")
    .set(auth())
    .send({ name: "Test", url: "https://example.com", ...extra });
  expect(res.status).toBe(201);
  return res.body as { id: string };
}

beforeAll(async () => {
  const reg = await request(app)
    .post("/auth/register")
    .send({ email, password: "password123" });
  token = reg.body.token;
  userId = subOf(token);
});

afterAll(async () => {
  await pool.query("delete from users where email = any($1)", [[email, limitEmail]]);
  await pool.end();
});

describe("request handling", () => {
  test("malformed JSON returns 400, not 500", async () => {
    const res = await request(app)
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Malformed JSON");
  });

  test("oversized bodies are rejected", async () => {
    const res = await request(app)
      .post("/auth/login")
      .send({ email: "a@b.com", password: "x".repeat(20_000) });
    expect(res.status).toBe(413);
  });

  test("unknown routes return 404", async () => {
    const res = await request(app).get("/does-not-exist");
    expect(res.status).toBe(404);
  });

  test("security headers are set and the framework is not advertised", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  test("auth endpoints are rate limited", async () => {
    const limited = buildApp({ authRateLimitMax: 3 });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await request(limited).post("/auth/login").send({});
      statuses.push(res.status);
    }
    expect(statuses).toEqual([400, 400, 400, 429]);
  });
});

describe("authentication", () => {
  test.each([
    ["no Authorization header", {}],
    ["a token without the Bearer prefix", { Authorization: "abc" }],
  ])("rejects %s", async (_label, headers) => {
    const res = await request(app).get("/monitors").set(headers);
    expect(res.status).toBe(401);
  });

  test("rejects a token signed with another secret", async () => {
    const forged = jwt.sign({ sub: String(userId) }, "some-other-secret");
    const res = await request(app)
      .get("/monitors")
      .set("Authorization", `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  test("rejects an expired token", async () => {
    const expired = jwt.sign({ sub: String(userId) }, config.jwtSecret, {
      expiresIn: -10,
    });
    const res = await request(app)
      .get("/monitors")
      .set("Authorization", `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });

  test("rejects a token with no subject", async () => {
    const noSub = jwt.sign({}, config.jwtSecret);
    const res = await request(app)
      .get("/monitors")
      .set("Authorization", `Bearer ${noSub}`);
    expect(res.status).toBe(401);
  });

  test("rejects a tampered token", async () => {
    const res = await request(app)
      .get("/monitors")
      .set("Authorization", `Bearer ${token}x`);
    expect(res.status).toBe(401);
  });

  test("login gives the same answer for an unknown email and a wrong password", async () => {
    const unknown = await request(app)
      .post("/auth/login")
      .send({ email: `nobody-${stamp}@test.com`, password: "password123" });
    const wrong = await request(app)
      .post("/auth/login")
      .send({ email, password: "wrong-password" });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  test("registration validates input and treats email case-insensitively", async () => {
    const short = await request(app)
      .post("/auth/register")
      .send({ email: `short-${stamp}@test.com`, password: "short" });
    expect(short.status).toBe(400);

    const badEmail = await request(app)
      .post("/auth/register")
      .send({ email: "not-an-email", password: "password123" });
    expect(badEmail.status).toBe(400);

    const upper = await request(app)
      .post("/auth/register")
      .send({ email: email.toUpperCase(), password: "password123" });
    expect(upper.status).toBe(409);
  });
});

describe("monitor rules", () => {
  test("non-numeric ids are rejected", async () => {
    const patch = await request(app).patch("/monitors/abc").set(auth()).send({ name: "x" });
    const del = await request(app).delete("/monitors/abc").set(auth());
    const inc = await request(app).get("/monitors/abc/incidents").set(auth());
    expect(patch.status).toBe(400);
    expect(del.status).toBe(400);
    expect(inc.status).toBe(400);
  });

  test("empty and invalid updates are rejected", async () => {
    const { id } = await createMonitor();
    const bodies = [
      {},
      { interval_seconds: 5 },
      { url: "ftp://example.com" },
      { url: "http://169.254.169.254/" },
      { name: "" },
      { expected_status: 99 },
    ];
    for (const body of bodies) {
      const res = await request(app).patch(`/monitors/${id}`).set(auth()).send(body);
      expect(res.status).toBe(400);
    }
  });

  test("protected fields cannot be set through the API", async () => {
    const { id } = await createMonitor();
    const res = await request(app)
      .patch(`/monitors/${id}`)
      .set(auth())
      .send({ state: "down", user_id: 1, consecutive_failures: 9 });
    expect(res.status).toBe(400);

    const { rows } = await pool.query(
      "select state, user_id, consecutive_failures from monitors where id = $1",
      [id]
    );
    expect(rows[0].state).toBe("unknown");
    expect(Number(rows[0].user_id)).toBe(userId);
    expect(rows[0].consecutive_failures).toBe(0);
  });

  test("the per-user monitor limit is enforced", async () => {
    const reg = await request(app)
      .post("/auth/register")
      .send({ email: limitEmail, password: "password123" });
    const limitToken = reg.body.token as string;

    await pool.query(
      `insert into monitors (user_id, name, url, interval_seconds, slug)
       select $1::bigint, 'm' || g, 'https://example.com', 60,
              md5(random()::text || g::text)
       from generate_series(1, 10) g`,
      [subOf(limitToken)]
    );

    const res = await request(app)
      .post("/monitors")
      .set("Authorization", `Bearer ${limitToken}`)
      .send({ name: "One too many", url: "https://example.com" });
    expect(res.status).toBe(403);
  });

  test("schedules follow the monitor through create, pause and delete", async () => {
    (applySchedule as jest.Mock).mockClear();
    (removeSchedule as jest.Mock).mockClear();

    const { id } = await createMonitor({ interval_seconds: 120 });
    expect(applySchedule).toHaveBeenLastCalledWith(
      expect.objectContaining({ interval_seconds: 120, is_active: true })
    );

    await request(app).patch(`/monitors/${id}`).set(auth()).send({ is_active: false });
    expect(applySchedule).toHaveBeenLastCalledWith(
      expect.objectContaining({ is_active: false })
    );

    await request(app).delete(`/monitors/${id}`).set(auth());
    expect(removeSchedule).toHaveBeenCalledWith(Number(id));
  });
});

test("monitors are private by default and can be made public", async () => {
  const created = await createMonitor();
  const { rows } = await pool.query("select is_public from monitors where id = $1", [created.id]);
  expect(rows[0].is_public).toBe(false);

  const patched = await request(app)
    .patch(`/monitors/${created.id}`)
    .set(auth())
    .send({ is_public: true });
  expect(patched.status).toBe(200);
  expect(patched.body.is_public).toBe(true);

  const bad = await request(app)
    .patch(`/monitors/${created.id}`)
    .set(auth())
    .send({ is_public: "yes" });
  expect(bad.status).toBe(400);
});

test("the root redirects to the dashboard", async () => {
  const res = await request(app).get("/");
  expect(res.status).toBe(302);
  expect(res.headers.location).toBe("/app/");
});