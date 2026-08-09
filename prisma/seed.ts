import "dotenv/config";

import type { Gender, ItemType, Location } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";

/**
 * Seed script.
 *
 * Idempotent — safe to run repeatedly. Creates the OWNER from OWNER_EMAIL, and
 * optionally a small set of sample people and items for local development.
 *
 *   npm run seed                 owner only (safe against any database)
 *   npm run seed -- --samples    owner plus sample directory and catalogue
 *
 * Sample data is opt-in so this can never quietly inject fake people into a
 * database that is about to hold real ones.
 */

const withSamples = process.argv.includes("--samples");

async function seedOwner(): Promise<void> {
  const ownerEmail = process.env["OWNER_EMAIL"]?.toLowerCase().trim();

  if (!ownerEmail) {
    throw new Error("OWNER_EMAIL is not set — see .env.example");
  }

  const existing = await db.user.findUnique({ where: { email: ownerEmail } });

  if (existing) {
    if (existing.role !== "OWNER" || !existing.isActive) {
      await db.user.update({
        where: { email: ownerEmail },
        data: { role: "OWNER", isActive: true, isAuditor: true, genderScope: "BOTH" },
      });
      console.log(`  owner restored: ${ownerEmail}`);
    } else {
      console.log(`  owner already present: ${ownerEmail}`);
    }
    return;
  }

  const owner = await db.user.create({
    data: {
      email: ownerEmail,
      role: "OWNER",
      genderScope: "BOTH",
      isAuditor: true,
      isActive: true,
    },
  });

  await writeAudit(db, {
    action: "USER_CREATED",
    actorEmail: "system:seed",
    entityType: "User",
    entityId: owner.id,
    summary: `Owner seeded: ${ownerEmail}`,
  });

  console.log(`  owner created: ${ownerEmail}`);
}

const SAMPLE_PEOPLE: Array<{
  sid: string;
  firstName: string;
  surname: string;
  gender: Gender;
  phone?: string;
}> = [
  { sid: "1001", firstName: "Nikhil", surname: "Patel", gender: "GENTS", phone: "+33612345678" },
  { sid: "1002", firstName: "Rohan", surname: "Shah", gender: "GENTS" },
  { sid: "1003", firstName: "Amit", surname: "Desai", gender: "GENTS", phone: "+447400123456" },
  { sid: "1004", firstName: "Kiran", surname: "Mehta", gender: "GENTS" },
  { sid: "1005", firstName: "Dev", surname: "Joshi", gender: "GENTS", phone: "+919825012345" },
  { sid: "2001", firstName: "Priya", surname: "Trivedi", gender: "LADIES", phone: "+33698765432" },
  { sid: "2002", firstName: "Anjali", surname: "Bhatt", gender: "LADIES" },
  { sid: "2003", firstName: "Meera", surname: "Raval", gender: "LADIES", phone: "+447400123457" },
  { sid: "2004", firstName: "Sneha", surname: "Vyas", gender: "LADIES" },
  { sid: "2005", firstName: "Riya", surname: "Modi", gender: "LADIES" },
];

const SAMPLE_ITEMS: Array<{
  type: ItemType;
  seq: number;
  name: string;
  category: string;
  totalQty: number;
  rack?: number;
  rowLetter?: string;
  box?: number;
  origin: Location;
}> = [
  { type: "PROP", seq: 1, name: "Brass diya (large)", category: "Ritual", totalQty: 40, rack: 1, rowLetter: "A", box: 1, origin: "INDIA" },
  { type: "PROP", seq: 2, name: "Wooden throne", category: "Furniture", totalQty: 2, rack: 1, rowLetter: "A", box: 2, origin: "LONDON" },
  { type: "PROP", seq: 3, name: "Garland (marigold)", category: "Decor", totalQty: 150, rack: 1, rowLetter: "B", box: 1, origin: "INDIA" },
  { type: "PROP", seq: 4, name: "Silver kalash", category: "Ritual", totalQty: 12, rack: 2, rowLetter: "A", box: 3, origin: "USA" },
  { type: "PROP", seq: 5, name: "Backdrop banner 3m", category: "Staging", totalQty: 6, rack: 2, rowLetter: "B", box: 1, origin: "LONDON" },
  { type: "PROP", seq: 6, name: "Dhol drum", category: "Music", totalQty: 8, rack: 3, rowLetter: "A", box: 2, origin: "INDIA" },
  { type: "PROP", seq: 7, name: "Flag pole (saffron)", category: "Decor", totalQty: 24, origin: "PARIS" },
  { type: "COSTUME", seq: 1, name: "Kediyu (adult, medium)", category: "Folk", totalQty: 30, rack: 4, rowLetter: "A", box: 1, origin: "INDIA" },
  { type: "COSTUME", seq: 2, name: "Chaniya choli (adult)", category: "Folk", totalQty: 35, rack: 4, rowLetter: "A", box: 2, origin: "INDIA" },
  { type: "COSTUME", seq: 3, name: "Dhoti (white)", category: "Traditional", totalQty: 60, rack: 4, rowLetter: "B", box: 1, origin: "LONDON" },
  { type: "COSTUME", seq: 4, name: "Turban (saffron)", category: "Headwear", totalQty: 45, rack: 5, rowLetter: "A", box: 1, origin: "INDIA" },
  { type: "COSTUME", seq: 5, name: "Sari (ceremonial)", category: "Traditional", totalQty: 20, rack: 5, rowLetter: "A", box: 2, origin: "USA" },
  { type: "COSTUME", seq: 6, name: "Child kurta set", category: "Children", totalQty: 50, rack: 5, rowLetter: "B", box: 1, origin: "INDIA" },
];

function itemCode(type: ItemType, seq: number): string {
  return `${type === "PROP" ? "P" : "C"}-${String(seq).padStart(3, "0")}`;
}

async function seedSamples(): Promise<void> {
  for (const person of SAMPLE_PEOPLE) {
    const record = await db.person.upsert({
      where: { sid: person.sid },
      update: {
        firstName: person.firstName,
        surname: person.surname,
        gender: person.gender,
        importedAt: new Date(),
      },
      create: {
        sid: person.sid,
        firstName: person.firstName,
        surname: person.surname,
        gender: person.gender,
        importedAt: new Date(),
      },
    });

    // A contact row always exists; phoneE164 is null when unknown. The desk
    // reads a `hasPhone` boolean from this, never the number itself.
    await db.personContact.upsert({
      where: { personId: record.id },
      update: {},
      create: {
        personId: record.id,
        phoneE164: person.phone ?? null,
        phoneCountry: person.phone ? null : null,
      },
    });
  }
  console.log(`  ${SAMPLE_PEOPLE.length} sample people`);

  for (const item of SAMPLE_ITEMS) {
    const code = itemCode(item.type, item.seq);
    await db.item.upsert({
      where: { code },
      update: {},
      create: {
        code,
        type: item.type,
        seq: item.seq,
        name: item.name,
        category: item.category,
        totalQty: item.totalQty,
        rack: item.rack ?? null,
        rowLetter: item.rowLetter ?? null,
        box: item.box ?? null,
        origin: item.origin,
      },
    });
  }
  console.log(`  ${SAMPLE_ITEMS.length} sample items`);
}

async function main(): Promise<void> {
  console.log("Seeding…");
  await seedOwner();

  if (withSamples) {
    await seedSamples();
  } else {
    console.log("  (skipping samples — pass --samples to include them)");
  }

  console.log("Done.");
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void db.$disconnect();
  });
