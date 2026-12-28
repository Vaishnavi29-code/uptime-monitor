jest.mock("./scheduler", () => ({
  applySchedule: jest.fn(),
  removeSchedule: jest.fn(),
}));

import request from "supertest";
import { buildApp } from "./app";
import { pool } from "./db";

const app = buildApp();
const email = `user-${Date.now()}@test.com`;
const otherEmail = `other-${Date.now()}@test.com`;
let token = "";
let otherToken = "";

afterAll(async () => {
  await pool.query("delete from users where email = any($1)", [[email, otherEmail]]);
  await pool.end();
});

test("GET /health returns ok", async () => {
  const res = await request(app).get("/health");
  expect(res.status).toBe(200);
});

test("register, reject duplicate, and login", async () => {
  const reg = await request(app)
    .post("/auth/register")
    .send({ email, password: "password123" });
  expect(reg.status).toBe(201);
  token = reg.body.token;

  const dup = await request(app)
    .post("/auth/register")
    .send({ email, password: "password123" });
  expect(dup.status).toBe(409);

  const bad = await request(app)
    .post("/auth/login")
    .send({ email, password: "wrongpassword" });
  expect(bad.status).toBe(401);

  const ok = await request(app)
    .post("/auth/login")
    .send({ email, password: "password123" });
  expect(ok.status).toBe(200);

  const other = await request(app)
    .post("/auth/register")
    .send({ email: otherEmail, password: "password123" });
  otherToken = other.body.token;
});

test("monitors require a token", async () => {
  const res = await request(app).get("/monitors");
  expect(res.status).toBe(401);
});

test("create, list, update and delete a monitor", async () => {
  const created = await request(app)
    .post("/monitors")
    .set("Authorization", `Bearer ${token}`)
    .send({ name: "My app", url: "https://example.com" });
  expect(created.status).toBe(201);
  const id = created.body.id;

  const list = await request(app)
    .get("/monitors")
    .set("Authorization", `Bearer ${token}`);
  expect(list.body.length).toBe(1);

  const patched = await request(app)
    .patch(`/monitors/${id}`)
    .set("Authorization", `Bearer ${token}`)
    .send({ name: "Renamed" });
  expect(patched.body.name).toBe("Renamed");

  const del = await request(app)
    .delete(`/monitors/${id}`)
    .set("Authorization", `Bearer ${token}`);
  expect(del.status).toBe(204);
});

test("a user cannot touch another user's monitor", async () => {
  const created = await request(app)
    .post("/monitors")
    .set("Authorization", `Bearer ${token}`)
    .send({ name: "Private", url: "https://example.com" });
  const id = created.body.id;

  const read = await request(app)
    .get("/monitors")
    .set("Authorization", `Bearer ${otherToken}`);
  expect(read.body.length).toBe(0);

  const patch = await request(app)
    .patch(`/monitors/${id}`)
    .set("Authorization", `Bearer ${otherToken}`)
    .send({ name: "Hacked" });
  expect(patch.status).toBe(404);

  const del = await request(app)
    .delete(`/monitors/${id}`)
    .set("Authorization", `Bearer ${otherToken}`);
  expect(del.status).toBe(404);
});

test("rejects bad input", async () => {
  const res = await request(app)
    .post("/monitors")
    .set("Authorization", `Bearer ${token}`)
    .send({ name: "Bad", url: "ftp://example.com" });
  expect(res.status).toBe(400);

  const tooFast = await request(app)
    .post("/monitors")
    .set("Authorization", `Bearer ${token}`)
    .send({ name: "Fast", url: "https://example.com", interval_seconds: 5 });
  expect(tooFast.status).toBe(400);
});

test("rejects monitors that point at internal addresses", async () => {
  const urls = [
    "http://localhost:3000",
    "http://127.0.0.1",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://2130706433/",
  ];
  for (const url of urls) {
    const res = await request(app)
      .post("/monitors")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Internal", url });
    expect(res.status).toBe(400);
  }
});


test("incidents and checks are readable by the owner only", async () => {
  const created = await request(app)
    .post("/monitors")
    .set("Authorization", `Bearer ${token}`)
    .send({ name: "Readable", url: "https://example.com" });
  const id = created.body.id;

  const mine = await request(app)
    .get(`/monitors/${id}/incidents`)
    .set("Authorization", `Bearer ${token}`);
  expect(mine.status).toBe(200);
  expect(mine.body).toEqual([]);

  const checks = await request(app)
    .get(`/monitors/${id}/checks?limit=10`)
    .set("Authorization", `Bearer ${token}`);
  expect(checks.status).toBe(200);
  expect(Array.isArray(checks.body)).toBe(true);

  const theirs = await request(app)
    .get(`/monitors/${id}/incidents`)
    .set("Authorization", `Bearer ${otherToken}`);
  expect(theirs.status).toBe(404);

  const theirChecks = await request(app)
    .get(`/monitors/${id}/checks`)
    .set("Authorization", `Bearer ${otherToken}`);
  expect(theirChecks.status).toBe(404);
});