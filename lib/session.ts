// Sign-in check that also honours sign-out. The signature check alone (used by proxy.ts)
// cannot know that a session was ended, so pages, actions and routes use this.
import { prisma } from "./prisma";
import { verifyDashboardSessionToken } from "./dashboardAuth";
import { tokenId } from "./security";

const revoked = (id: string) => `revoked_${id}`;

export async function hasActiveSession(token: string | undefined) {
  if (!(await verifyDashboardSessionToken(token))) return false;
  const id = tokenId(token!);
  return !!id && (await prisma.message.count({ where: { sessionId: revoked(id) } })) === 0;
}

export async function revokeSession(token: string | undefined) {
  if (!(await verifyDashboardSessionToken(token))) return;
  const id = tokenId(token!);
  if (!id) return;
  await prisma.message.create({
    data: { sessionId: revoked(id), channel: "CHAT", role: "SYSTEM", content: "signed out" },
  });
}
