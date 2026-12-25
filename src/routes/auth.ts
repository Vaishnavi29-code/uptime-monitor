import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../db";
import { signToken } from "../auth";

export const authRouter = Router();

const credentials = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(100),
});

authRouter.post("/register", async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid email or password" });
  }
  const email = parsed.data.email.toLowerCase();
  const hash = await bcrypt.hash(parsed.data.password, 12);

  try {
    const result = await pool.query(
      "insert into users (email, password_hash) values ($1, $2) returning id",
      [email, hash]
    );
    const id = result.rows[0].id as number;
    return res.status(201).json({ token: signToken(id) });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      return res.status(409).json({ error: "Email already registered" });
    }
    throw err;
  }
});

authRouter.post("/login", async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid email or password" });
  }
  const email = parsed.data.email.toLowerCase();
  const result = await pool.query(
    "select id, password_hash from users where email = $1",
    [email]
  );
  const user = result.rows[0];
  const ok = user && (await bcrypt.compare(parsed.data.password, user.password_hash));
  if (!ok) {
    return res.status(401).json({ error: "Wrong email or password" });
  }
  return res.json({ token: signToken(user.id as number) });
});