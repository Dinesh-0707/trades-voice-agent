import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SESSION_SECRET = "test-only-secret-".padEnd(48, "x");
process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/none";
process.env.DASHBOARD_PASSWORD = "correct-horse";

let attempts = 0;
(globalThis as unknown as { prisma: unknown }).prisma = {
  message: {
    count: async () => attempts,
    create: async () => void attempts++,
    deleteMany: async () => void (attempts = 0),
  },
};

test("seed route ignores a password in the URL and limits guesses", async () => {
  const { NextRequest } = await import("next/server");
  const { POST } = await import("../app/api/admin/seed/route");
  const call = () =>
    POST(new NextRequest("https://x.test/api/admin/seed?key=correct-horse", { method: "POST" }));
  for (let i = 0; i < 5; i++) assert.equal((await call()).status, 401);
  assert.equal((await call()).status, 429);
});
