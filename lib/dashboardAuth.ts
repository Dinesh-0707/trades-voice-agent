import { passwordVersion, signToken, verifyToken } from "./security";

const COOKIE_NAME = "dispatch_session";

export async function createDashboardSessionToken() {
  const pv = passwordVersion(process.env.DASHBOARD_PASSWORD);
  return signToken({ role: "dispatcher", pv }, "dispatcher", 60 * 60 * 12);
}

export async function verifyDashboardSessionToken(token: string | undefined) {
  const payload = await verifyToken(token, "dispatcher");
  return payload?.role === "dispatcher" && payload.pv === passwordVersion(process.env.DASHBOARD_PASSWORD);
}

export { COOKIE_NAME };
