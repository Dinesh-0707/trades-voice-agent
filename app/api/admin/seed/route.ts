import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { admitLoginAttempt, clearLoginAttempts } from "@/lib/rateLimit";
import { hashClient, safeEqual } from "@/lib/security";

export async function POST(request: NextRequest) {
  // Header, not query string, so the password does not end up in request logs.
  const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const clientHash = hashClient(request.headers);
  if (!(await admitLoginAttempt(clientHash))) {
    return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  }
  if (!process.env.DASHBOARD_PASSWORD || !safeEqual(key, process.env.DASHBOARD_PASSWORD)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  await clearLoginAttempts(clientHash);

  await prisma.quote.deleteMany();
  await prisma.job.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.technician.deleteMany();

  const [mike, priya] = await Promise.all([
    prisma.technician.create({ data: { name: "Mike R.", available: true } }),
    prisma.technician.create({ data: { name: "Priya S.", available: true } }),
  ]);

  const tom = await prisma.customer.create({
    data: { name: "Tom Bracken", phone: "555-0199", address: "48 Larkspur Rd" },
  });

  await prisma.quote.create({
    data: {
      customerId: tom.id,
      description: "Roof repair — replace damaged flashing and reseal",
      amountCents: 420000,
      status: "SENT",
    },
  });

  return NextResponse.json({
    ok: true,
    technicians: [mike.name, priya.name],
    seededQuoteFor: tom.name,
  });
}
