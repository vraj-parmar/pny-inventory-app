import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "../../src/generated/prisma/client";

/**
 * Demo people, one per situation the tent will actually hit.
 *
 * The point is to be able to TYPE a SID into the desk and watch the right thing
 * happen, rather than reasoning about whether it would. Every scenario the
 * integration suite asserts has a person here with the same number, so a
 * failing test and a misbehaving screen are the same scenario and you can look
 * at either one.
 *
 *   npx tsx prisma/seed/scenarios.ts          seed or refresh them
 *   npx tsx prisma/seed/scenarios.ts --clear  remove them again
 *
 * SAFETY. It only ever touches SIDs beginning 99 and the boxes those people
 * lead, and it refuses to run if the directory already holds one of them. The member directory and the real prop catalogue are read,
 * never written — nothing here can reach a real person or a real item.
 *
 * Re-running is safe: it clears its own rows first, so the scenarios go back to
 * their starting state and a demo can be run twice.
 */

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

/**
 * Demo SIDs are NUMBERS, like the real ones.
 *
 * The desk field is a numeric keypad because every real SID is a number, so a
 * demo person called "D-01" is testing a path no volunteer will ever take —
 * and testing it on a laptop keyboard hides how the thing actually behaves in
 * a tent. 99xxx sits clear of the directory's five-digit range.
 */
const DEMO_SID = "99";

/**
 * Box labels start here. Demo boxes have to READ like real ones — "Box 901" is
 * a box number, "Box DEMO-01" is a reminder that you are looking at a fixture —
 * so they are numbered out of the way of the real ones rather than prefixed.
 * Nothing keys off the number: cleanup finds them through their lead.
 */
const FIRST_BOX = 901;

interface Scenario {
  sid: string;
  firstName: string;
  surname: string;
  gender: "GENTS" | "LADIES";
  what: string;
  boxes: Array<{ event: "A" | "B"; props: number; group: string }>;
  costumes: Array<{ event: "A" | "B" }>;
  /** Collect it during seeding, so the screen starts in the "after" state. */
  preCollected?: boolean;
}

const SCENARIOS: Scenario[] = [
  {
    sid: "99001",
    firstName: "Amit",
    surname: "Group-Lead",
    gender: "GENTS",
    what: "One box, one event. The plainest group lead.",
    boxes: [{ event: "A", props: 4, group: "Drum Group" }],
    costumes: [],
  },
  {
    sid: "99002",
    firstName: "Priya",
    surname: "Costume-Only",
    gender: "LADIES",
    what: "One costume, no box. Does not know what she is collecting.",
    boxes: [],
    costumes: [{ event: "A" }],
  },
  {
    sid: "99003",
    firstName: "Ravi",
    surname: "Both",
    gender: "GENTS",
    what: "A box AND his own costume, same event. The common case.",
    boxes: [{ event: "A", props: 5, group: "Flag Bearers" }],
    costumes: [{ event: "A" }],
  },
  {
    sid: "99004",
    firstName: "Nisha",
    surname: "Two-Days",
    gender: "LADIES",
    what: "Leads on both days. Two events, each with its own box and costume.",
    boxes: [
      { event: "A", props: 3, group: "Escort Group" },
      { event: "B", props: 6, group: "Parade Front" },
    ],
    costumes: [{ event: "A" }, { event: "B" }],
  },
  {
    sid: "99005",
    firstName: "Sanjay",
    surname: "Nothing",
    gender: "GENTS",
    what: "Allocated nothing. Must still be able to take extras.",
    boxes: [],
    costumes: [],
  },
  {
    sid: "99006",
    firstName: "Meera",
    surname: "Two-Boxes",
    gender: "LADIES",
    what: "Two boxes in one event — tick them separately, collect at different times.",
    boxes: [
      { event: "A", props: 4, group: "Choir A" },
      { event: "A", props: 2, group: "Choir B" },
    ],
    costumes: [],
  },
  {
    sid: "99007",
    firstName: "Kiran",
    surname: "Already-Gone",
    gender: "GENTS",
    what: "Collected everything already. Should read as having nothing left.",
    boxes: [{ event: "A", props: 3, group: "Early Birds" }],
    costumes: [{ event: "A" }],
    preCollected: true,
  },
  {
    sid: "99008",
    firstName: "Deepa",
    surname: "Half-Gone",
    gender: "LADIES",
    what: "Box already collected, costume still due. Only the costume shows.",
    boxes: [{ event: "A", props: 3, group: "Late Costume" }],
    costumes: [{ event: "A" }],
  },
];

async function clear() {
  const people = await db.person.findMany({
    where: { sid: { startsWith: DEMO_SID } },
    select: { id: true },
  });
  const ids = people.map((p) => p.id);

  const transactions = await db.checkoutTransaction.findMany({
    where: { personId: { in: ids } },
    select: { id: true },
  });
  const txIds = transactions.map((t) => t.id);

  await db.returnTransaction.deleteMany({ where: { personId: { in: ids } } });
  await db.checkoutLine.deleteMany({ where: { transactionId: { in: txIds } } });
  await db.checkoutTransaction.deleteMany({ where: { id: { in: txIds } } });
  await db.costumeAllocation.deleteMany({ where: { personId: { in: ids } } });
  // Through the lead, not the label — that is what makes a realistic box
  // number safe to use without it becoming a thing cleanup has to recognise.
  await db.boxItem.deleteMany({ where: { box: { leadPersonId: { in: ids } } } });
  await db.box.deleteMany({ where: { leadPersonId: { in: ids } } });
  await db.person.deleteMany({ where: { id: { in: ids } } });

  return { people: ids.length, transactions: txIds.length };
}

async function main() {
  if (process.argv.includes("--clear")) {
    const removed = await clear();
    console.log(`Removed ${removed.people} demo people and ${removed.transactions} transactions.`);
    return;
  }

  const removed = await clear();
  if (removed.people > 0) console.log(`Cleared ${removed.people} demo people from a previous run.\n`);

  /**
   * Never write over a real person. The 99xxx range is chosen to be clear of
   * the directory, but "chosen to be" is not "checked to be", and the cost of
   * being wrong is a member's record replaced by a fixture.
   */
  const clash = await db.person.findMany({
    where: { sid: { in: SCENARIOS.map((s) => s.sid) } },
    select: { sid: true },
  });
  if (clash.length > 0) {
    throw new Error(
      `The directory already holds ${clash.map((c) => c.sid).join(", ")}. ` +
        "Pick a different demo range rather than overwriting real people.",
    );
  }

  const events = await db.event.findMany({
    where: { isActive: true },
    orderBy: [{ date: "asc" }, { sortOrder: "asc" }],
    select: { id: true, code: true, name: true, date: true },
  });
  if (events.length < 2) {
    throw new Error(
      `Need two active events to seed against; found ${events.length}. Create them first.`,
    );
  }
  const eventOf = { A: events[0]!, B: events[1]! };

  // Real catalogue items, read only. A demo that shows fake prop names teaches
  // the wrong thing — volunteers should recognise what is on the screen.
  const props = await db.item.findMany({
    where: { type: "PROP" },
    orderBy: { seq: "asc" },
    take: 30,
    select: { id: true, code: true },
  });
  const costumes = await db.item.findMany({
    where: { type: "COSTUME" },
    orderBy: { seq: "asc" },
    take: 20,
    select: { id: true, code: true },
  });
  if (props.length === 0 || costumes.length === 0) {
    throw new Error("The catalogue is empty — import props and costumes before seeding scenarios.");
  }

  const actor = await db.user.findFirst({
    where: { role: "OWNER", isActive: true },
    select: { id: true },
  });
  if (!actor) throw new Error("No active OWNER to attribute the pre-collected demos to.");

  let boxNumber = FIRST_BOX;
  let costumeCursor = 0;

  for (const scenario of SCENARIOS) {
    const person = await db.person.create({
      data: {
        sid: scenario.sid,
        firstName: scenario.firstName,
        surname: scenario.surname,
        gender: scenario.gender,
      },
    });

    const madeBoxes: string[] = [];
    for (const spec of scenario.boxes) {
      const chosen = props.slice(0, spec.props);
      const box = await db.box.create({
        data: {
          eventId: eventOf[spec.event].id,
          label: String(boxNumber++),
          leadPersonId: person.id,
          groupName: spec.group,
          isPacked: true,
          items: { create: chosen.map((item) => ({ itemId: item.id, plannedQty: 1 })) },
        },
      });
      madeBoxes.push(box.id);
    }

    const madeAllocations: string[] = [];
    for (const spec of scenario.costumes) {
      const item = costumes[costumeCursor++ % costumes.length]!;
      const allocation = await db.costumeAllocation.create({
        data: { eventId: eventOf[spec.event].id, personId: person.id, itemId: item.id },
      });
      madeAllocations.push(allocation.id);
    }

    /**
     * D-07 arrives having collected the lot; D-08 has taken only the box. Both
     * are stamped directly rather than by running a check-out, because the
     * point is the STATE the desk finds, not how it got there.
     */
    const now = new Date();
    if (scenario.preCollected) {
      await db.box.updateMany({
        where: { id: { in: madeBoxes } },
        data: { collectedAt: now, collectedByPersonId: person.id },
      });
      await db.costumeAllocation.updateMany({
        where: { id: { in: madeAllocations } },
        data: { collectedAt: now, collectedByPersonId: person.id },
      });
    } else if (scenario.sid === "D-08" && madeBoxes.length > 0) {
      await db.box.updateMany({
        where: { id: madeBoxes[0]! },
        data: { collectedAt: now, collectedByPersonId: person.id },
      });
    }

    const summary = [
      scenario.boxes.length ? `${scenario.boxes.length} box` : null,
      scenario.costumes.length ? `${scenario.costumes.length} costume` : null,
    ]
      .filter(Boolean)
      .join(" + ");
    console.log(
      `  ${scenario.sid}  ${scenario.firstName} ${scenario.surname}`.padEnd(34) +
        `${summary || "nothing"}`.padEnd(20) +
        scenario.what,
    );
  }

  console.log(
    `\nSeeded ${SCENARIOS.length} demo people against ${eventOf.A.name} and ${eventOf.B.name}.`,
  );
  console.log("Type any of these into the desk. Re-run to reset them.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
