import request from "supertest";
import { buildApp } from "./app";

test("GET /health returns ok", async () => {
  const res = await request(buildApp()).get("/health");
  expect(res.status).toBe(200);
  expect(res.body.status).toBe("ok");
});