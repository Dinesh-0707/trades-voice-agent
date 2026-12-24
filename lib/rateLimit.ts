// Database-backed limits built on the existing Message table, so they hold across
// serverless instances without a schema change.
import { prisma } from "./prisma";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function dailyLimit() {
  const value = Number(process.env.CHAT_DAILY_LIMIT);
  return Number.isInteger(value) && value > 0 ? value : 300;
}

/** Deletes messages older than MESSAGE_RETENTION_DAYS. Off unless that variable is set. */
export async function purgeExpiredMessages() {
  const days = Number(process.env.MESSAGE_RETENTION_DAYS);
  if (!Number.isInteger(days) || days < 1) return;
  await prisma.message.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - days * DAY) } } });
}

/**
 * Stores the visitor's message first, then counts. Counting after the insert means
 * parallel requests see each other and cannot all slip under the limit.
 * Returns false (and removes the message) when a limit is exceeded.
 */
export async function admitMessage(
  sessionId: string,
  content: string,
  channel: "CHAT" | "VOICE",
  clientHash?: string
): Promise<boolean> {
  await purgeExpiredMessages();
  const row = await prisma.message.create({
    data: { sessionId, channel, role: "USER", content },
  });
  const now = Date.now();
  const since = (ms: number) => ({ role: "USER" as const, createdAt: { gte: new Date(now - ms) } });
  const byClient = clientHash ? { sessionId: { startsWith: `web_${clientHash}_` } } : { sessionId };

  const [perMinute, perSession, perClient, total] = await Promise.all([
    prisma.message.count({ where: { ...since(MINUTE), ...byClient } }),
    prisma.message.count({ where: { ...since(DAY), sessionId } }),
    prisma.message.count({ where: { ...since(DAY), ...byClient } }),
    prisma.message.count({ where: since(DAY) }),
  ]);

  if (perMinute <= 8 && perSession <= 30 && perClient <= 60 && total <= dailyLimit()) return true;
  await prisma.message.delete({ where: { id: row.id } });
  return false;
}

/** At most 5 password attempts per client in 15 minutes. */
export async function admitLoginAttempt(clientHash: string): Promise<boolean> {
  const sessionId = `login_${clientHash}`;
  const where = { sessionId, createdAt: { gte: new Date(Date.now() - 15 * MINUTE) } };
  if ((await prisma.message.count({ where })) >= 5) return false;
  await prisma.message.create({
    data: { sessionId, channel: "CHAT", role: "SYSTEM", content: "login attempt" },
  });
  return (await prisma.message.count({ where })) <= 5;
}

export async function clearLoginAttempts(clientHash: string) {
  await prisma.message.deleteMany({ where: { sessionId: `login_${clientHash}` } });
}
