import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SESSION_SECRET = "test-only-secret-".padEnd(48, "x");
process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/none";

// In-memory stand-in for the one table the limits use. lib/prisma picks up globalThis.prisma.
type Row = { id: number; sessionId: string; role: string; content: string; createdAt: Date };
let rows: Row[] = [];
let nextId = 1;
type Where = { sessionId?: string | { startsWith: string }; role?: string; createdAt?: { gte?: Date; lt?: Date } };
const matches = (row: Row, w: Where) =>
  (w.role === undefined || row.role === w.role) &&
  (w.createdAt?.gte === undefined || row.createdAt >= w.createdAt.gte) &&
  (w.createdAt?.lt === undefined || row.createdAt < w.createdAt.lt) &&
  (w.sessionId === undefined ||
    (typeof w.sessionId === "string"
      ? row.sessionId === w.sessionId
      : row.sessionId.startsWith(w.sessionId.startsWith)));
(globalThis as unknown as { prisma: unknown }).prisma = {
  message: {
    create: async ({ data }: { data: Omit<Row, "id" | "createdAt"> }) => {
      const row = { ...data, id: nextId++, createdAt: new Date() };
      rows.push(row);
      return row;
    },
    count: async ({ where }: { where: Where }) => rows.filter((r) => matches(r, where)).length,
    delete: async ({ where }: { where: { id: number } }) => {
      rows = rows.filter((r) => r.id !== where.id);
    },
    deleteMany: async ({ where }: { where: Where }) => {
      rows = rows.filter((r) => !matches(r, where));
    },
  },
};

test("visitor cookie: round trips, rejects tampering and other audiences", async () => {
  const { signToken, readVisitorId } = await import("../lib/security");
  const token = await signToken({ sid: "web_a_1" }, "visitor", 60);
  assert.equal(await readVisitorId(token), "web_a_1");
  assert.equal(await readVisitorId(token.slice(0, -2) + "zz"), null);
  assert.equal(await readVisitorId(await signToken({ sid: "web_a_1" }, "other", 60)), null);
  assert.equal(await readVisitorId("web_a_1"), null);
});

test("a missing or short SESSION_SECRET is refused", async () => {
  const { sessionSecret } = await import("../lib/security");
  const saved = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "short";
  assert.throws(sessionSecret);
  process.env.SESSION_SECRET = saved;
});

test("message validation", async () => {
  const { parseMessage } = await import("../lib/security");
  assert.ok("error" in parseMessage(null));
  assert.ok("error" in parseMessage({ message: 5 }));
  assert.ok("error" in parseMessage({ message: "   " }));
  assert.ok("error" in parseMessage({ message: "x".repeat(1001) }));
  assert.deepEqual(parseMessage({ message: " hi " }), { message: "hi" });
});

test("rate limit holds under parallel requests", async () => {
  rows = [];
  const { admitMessage } = await import("../lib/rateLimit");
  const results = await Promise.all(
    Array.from({ length: 25 }, () => admitMessage("web_abc_1", "hi", "CHAT", "abc"))
  );
  assert.ok(results.filter(Boolean).length <= 8);
});

test("new sessions from the same client share its limit", async () => {
  rows = [];
  const { admitMessage } = await import("../lib/rateLimit");
  for (let i = 0; i < 8; i++) assert.equal(await admitMessage(`web_abc_${i}`, "hi", "CHAT", "abc"), true);
  assert.equal(await admitMessage("web_abc_new", "hi", "CHAT", "abc"), false);
  assert.equal(await admitMessage("web_def_new", "hi", "CHAT", "def"), true);
});

test("sign-in attempts are capped", async () => {
  rows = [];
  const { admitLoginAttempt, clearLoginAttempts } = await import("../lib/rateLimit");
  for (let i = 0; i < 5; i++) assert.equal(await admitLoginAttempt("abc"), true);
  assert.equal(await admitLoginAttempt("abc"), false);
  await clearLoginAttempts("abc");
  assert.equal(await admitLoginAttempt("abc"), true);
});

test("Twilio validation fails closed without a token", async () => {
  delete process.env.TWILIO_AUTH_TOKEN;
  const { validateTwilioSignature } = await import("../lib/twilioAuth");
  assert.equal(validateTwilioSignature("https://x.test/a", {}, "sig"), false);
});

test("voice webhooks reject unsigned requests", async () => {
  process.env.TWILIO_AUTH_TOKEN = "t";
  const { NextRequest } = await import("next/server");
  for (const path of ["incoming", "respond"]) {
    const { POST } = await import(`../app/api/voice/${path}/route`);
    const res = await POST(
      new NextRequest(`https://x.test/api/voice/${path}`, { method: "POST", body: new URLSearchParams() })
    );
    assert.equal(res.status, 403);
  }
});

test("changing the password ends existing sessions", async () => {
  const { createDashboardSessionToken, verifyDashboardSessionToken } = await import("../lib/dashboardAuth");
  process.env.DASHBOARD_PASSWORD = "first-password";
  const token = await createDashboardSessionToken();
  assert.equal(await verifyDashboardSessionToken(token), true);
  process.env.DASHBOARD_PASSWORD = "second-password";
  assert.equal(await verifyDashboardSessionToken(token), false);
});

test("a correctly signed Twilio request is accepted", async () => {
  process.env.TWILIO_AUTH_TOKEN = "test-token";
  process.env.VOICE_ENABLED = "true";
  const twilio = (await import("twilio")).default;
  const { validateTwilioSignature } = await import("../lib/twilioAuth");
  const url = "https://x.test/api/voice/respond";
  const params = { CallSid: "CA1", SpeechResult: "hello" };
  const signature = twilio.getExpectedTwilioSignature("test-token", url, params);
  assert.equal(validateTwilioSignature(url, params, signature), true);
  assert.equal(validateTwilioSignature(url, { ...params, SpeechResult: "changed" }, signature), false);
});

test("a correctly signed request is refused while voice is switched off", async () => {
  process.env.TWILIO_AUTH_TOKEN = "test-token";
  delete process.env.VOICE_ENABLED;
  const twilio = (await import("twilio")).default;
  const { validateTwilioSignature } = await import("../lib/twilioAuth");
  const signature = twilio.getExpectedTwilioSignature("test-token", "https://x.test/a", {});
  assert.equal(validateTwilioSignature("https://x.test/a", {}, signature), false);
});

test("signing out revokes the session even if the cookie was copied", async () => {
  rows = [];
  const { createDashboardSessionToken: create } = await import("../lib/dashboardAuth");
  const { hasActiveSession, revokeSession } = await import("../lib/session");
  const [first, second] = [await create(), await create()];
  await revokeSession(first);
  assert.equal(await hasActiveSession(first), false);
  assert.equal(await hasActiveSession(second), true);
});

test("old messages are deleted only when retention is configured", async () => {
  const old = { id: 999, sessionId: "s", role: "USER", content: "x", createdAt: new Date(Date.now() - 40 * 86_400_000) };
  const { purgeExpiredMessages } = await import("../lib/rateLimit");
  rows = [old];
  delete process.env.MESSAGE_RETENTION_DAYS;
  await purgeExpiredMessages();
  assert.equal(rows.length, 1);
  process.env.MESSAGE_RETENTION_DAYS = "30";
  await purgeExpiredMessages();
  assert.equal(rows.length, 0);
  delete process.env.MESSAGE_RETENTION_DAYS;
});
