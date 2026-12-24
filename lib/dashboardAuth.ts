import { signToken, verifyToken } from "./security";

const COOKIE_NAME = "dispatch_session";

export async function createDashboardSessionToken() {
  return signToken({ role: "dispatcher" }, "dispatcher", 60 * 60 * 12);
}

export async function verifyDashboardSessionToken(token: string | undefined) {
  return (await verifyToken(token, "dispatcher"))?.role === "dispatcher";
}

export { COOKIE_NAME };
