import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { runAgentTurn, type AgentMessage } from "@/lib/agent";
import { admitMessage } from "@/lib/rateLimit";
import {
  VISITOR_COOKIE,
  VISITOR_TTL_SECONDS,
  hashClient,
  newVisitorId,
  parseMessage,
  readVisitorId,
  signToken,
} from "@/lib/security";

export async function POST(request: NextRequest) {
  const parsed = parseMessage(await request.json().catch(() => null));
  if ("error" in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    // The session ID comes only from a signed cookie issued here, never from the request body.
    const clientHash = hashClient(request.headers);
    const sessionId =
      (await readVisitorId(request.cookies.get(VISITOR_COOKIE)?.value)) ?? newVisitorId(clientHash);

    // Limit against the client the session was issued to.
    const owner = sessionId.split("_")[1];
    if (!(await admitMessage(sessionId, parsed.message, "CHAT", owner))) {
      return NextResponse.json(
        { error: "The demo has reached its message limit. Please try again later." },
        { status: 429 }
      );
    }

    const priorMessages = await prisma.message.findMany({
      where: { sessionId },
      orderBy: { createdAt: "asc" },
    });

    const history: AgentMessage[] = priorMessages.map((m) => ({
      role: m.role === "USER" ? "user" : "assistant",
      content: m.content,
    }));

    const { reply } = await runAgentTurn(history, sessionId, "CHAT");

    await prisma.message.create({
      data: { sessionId, channel: "CHAT", role: "ASSISTANT", content: reply },
    });

    const job = await prisma.job.findUnique({
      where: { sessionId },
      select: {
        reference: true,
        issue: true,
        urgency: true,
        status: true,
        eta: true,
        crmStatus: true,
        crmRef: true,
        customer: { select: { name: true, phone: true } },
        technician: { select: { name: true } },
      },
    });

    const response = NextResponse.json({ reply, job });
    response.cookies.set(VISITOR_COOKIE, await signToken({ sid: sessionId }, "visitor", VISITOR_TTL_SECONDS), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/chat",
      maxAge: VISITOR_TTL_SECONDS,
    });
    return response;
  } catch (error) {
    console.error("chat request failed:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "The assistant is unavailable right now." }, { status: 503 });
  }
}
