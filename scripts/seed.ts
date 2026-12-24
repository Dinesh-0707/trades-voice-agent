// Resets the demo data. Run from your own machine; it is deliberately not a web endpoint.
//   npm run seed                      shows which database would be wiped
//   npm run seed -- --confirm <host>  wipes jobs, quotes, customers, technicians and reseeds
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const host = new URL(url).hostname; // never print the URL: it contains the password

  const flag = process.argv.indexOf("--confirm");
  if (flag === -1 || process.argv[flag + 1] !== host) {
    console.log(`This deletes all demo data on ${host}.`);
    console.log(`To go ahead: npm run seed -- --confirm ${host}`);
    process.exitCode = 1;
    return;
  }

  const { prisma } = await import("../lib/prisma");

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

  console.log(`Seeded ${mike.name}, ${priya.name} and a quote for ${tom.name}.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
