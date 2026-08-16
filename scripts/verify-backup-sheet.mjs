/**
 * Exercises the backup Sheet's desk tabs the way a volunteer uses them, and
 * asserts the COMPUTED numbers — not the formulas.
 *
 * Run it after changing anything in `deskTabs()`, and before the event. Every
 * bug these tabs have had was invisible in the formula text and obvious the
 * moment a real movement was typed in: an SID stored as a number matching
 * nothing, a table computing one row off, a lookup wiped by tabbing across it.
 *
 *   SHEET_ID=<id> SA_JSON_BASE64=<base64 service account> \
 *     node scripts/verify-backup-sheet.mjs
 *
 * It writes to rows 2-9 of DESK ENTRY and clears them afterwards. Do not run it
 * while the desk is actually using the Sheet.
 */
import { createSign } from "node:crypto";

const SHEET_ID = process.env.SHEET_ID;
const SA = process.env.SA_JSON_BASE64;

if (!SHEET_ID || !SA) {
  console.error("Set SHEET_ID and SA_JSON_BASE64. See the comment at the top.");
  process.exit(1);
}

const account = JSON.parse(Buffer.from(SA, "base64").toString("utf8"));
const b64 = (x) =>
  Buffer.from(x).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const now = Math.floor(Date.now() / 1000);
const h = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
const c = b64(
  JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }),
);
const sg = createSign("RSA-SHA256");
sg.update(`${h}.${c}`);
const { access_token } = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: `${h}.${c}.${b64(sg.sign(account.private_key))}`,
  }),
}).then((r) => r.json());

const auth = { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" };
const api = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}`;

const get = async (r) =>
  (
    await fetch(`${api}/values/${encodeURIComponent(r)}?valueRenderOption=FORMATTED_VALUE`, {
      headers: auth,
    }).then((x) => x.json())
  ).values ?? [];

const put = async (r, values) =>
  fetch(`${api}/values/${encodeURIComponent(r)}?valueInputOption=USER_ENTERED`, {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({ values }),
  }).then((x) => x.json());

const num = (v) => Number(String(v ?? "").replace(/,/g, "")) || 0;
const settle = () => new Promise((r) => setTimeout(r, 2000));

let pass = 0;
let fail = 0;
function check(label, actual, expected) {
  const ok = String(actual) === String(expected);
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}  (got ${actual}, expected ${expected})`);
  if (ok) pass++;
  else fail++;
}

// Two real people, two real items.
const people = await get("'WHO IS WHO'!A2:B3");
const items = await get("'ON THE SHELF'!B2:E3");
const [sidA, nameA] = people[0];
const [sidB, nameB] = people[1];
const [codeA, , , shelfA] = items[0];
const [codeB, , , shelfB] = items[1];

console.log(`people: ${sidA} ${nameA} / ${sidB} ${nameB}`);
console.log(`items : ${codeA} (shelf ${shelfA}) / ${codeB} (shelf ${shelfB})`);

// Write a batch of movements the way a desk would over a morning.
const rows = [
  ["09:05", sidA, codeA, 5, "OUT", "", "Vol1", "No"],
  ["09:10", sidB, codeA, 2, "OUT", "", "Vol1", "No"],
  ["09:20", sidA, codeB, 4, "OUT", "", "Vol2", "No"],
  ["11:00", sidA, codeA, 2, "IN", "Good", "Vol1", "No"],
  ["11:05", sidA, codeA, 1, "IN", "Damaged", "Vol1", "No"],
  ["11:10", sidB, codeA, 1, "IN", "Lost", "Vol2", "No"],
  ["11:30", "999999999", codeA, 1, "OUT", "", "Vol1", "No"],
  ["11:35", sidA, "P-NOPE", 1, "OUT", "", "Vol1", "No"],
];

for (const [i, r] of rows.entries()) {
  const row = i + 2;
  await put(`'DESK ENTRY'!A${row}:B${row}`, [[r[0], r[1]]]);
  await put(`'DESK ENTRY'!D${row}`, [[r[2]]]);
  await put(`'DESK ENTRY'!F${row}:J${row}`, [[r[3], r[4], r[5], r[6], r[7]]]);
}
console.log(`\ntyped ${rows.length} movements`);
await settle();

console.log("\n--- DESK ENTRY auto-fill ---");
const entry = await get("'DESK ENTRY'!A2:J9");
check("row 1 name resolves", entry[0][2], nameA);
check("row 2 name resolves", entry[1][2], nameB);
check("unknown SID warns", entry[6][2], "⚠ SID not in directory");
check("unknown item code warns", entry[7][4], "⚠ item code not found");

console.log("\n--- LIVE STOCK ---");
const stock = await get("'LIVE STOCK'!A2:H3");
// codeA: out 5+2+1(unknown SID still leaves the shelf)=8, back Good 2, damaged/lost 2
check(`${codeA} taken out`, num(stock[0][4]), 8);
check(`${codeA} brought back (Good only)`, num(stock[0][5]), 2);
check(`${codeA} damaged or lost`, num(stock[0][6]), 2);
check(
  `${codeA} on shelf now = ${shelfA} - 8 + 2`,
  num(stock[0][7]),
  num(shelfA) - 8 + 2,
);
check(`${codeB} taken out`, num(stock[1][4]), 4);
check(`${codeB} on shelf now`, num(stock[1][7]), num(shelfB) - 4);

check(`${codeA} location column present`, stock[0][2] !== undefined && stock[0][2] !== "", true);

console.log("\n--- CHECK A PERSON: person A ---");
await put("'CHECK A PERSON'!B1", [[sidA]]);
await settle();
const pa = await get("'CHECK A PERSON'!A2:F6");
check("name resolves", pa[0][1], nameA);
// A: codeA out 5, back 3 (2 good + 1 damaged all count as handed back)
check(`${codeA} taken since`, num(pa[3][3]), 5);
check(`${codeA} brought back since`, num(pa[3][4]), 3);
check(`${codeA} still owes`, num(pa[3][5]), 2);
check(`${codeB} still owes`, num(pa[4][5]), 4);

console.log("\n--- CHECK A PERSON: person B (must not bleed) ---");
await put("'CHECK A PERSON'!B1", [[sidB]]);
await settle();
const pb = await get("'CHECK A PERSON'!A2:F6");
check("name resolves", pb[0][1], nameB);
check(`${codeA} taken since`, num(pb[3][3]), 2);
check(`${codeA} brought back since`, num(pb[3][4]), 1);
check(`${codeA} still owes`, num(pb[3][5]), 1);
check(`${codeB} untouched by B`, num(pb[4][5]), 0);

console.log("\n--- cleanup ---");
for (let i = 0; i < rows.length; i++) {
  const row = i + 2;
  await put(`'DESK ENTRY'!A${row}:B${row}`, [["", ""]]);
  await put(`'DESK ENTRY'!D${row}`, [[""]]);
  await put(`'DESK ENTRY'!F${row}:J${row}`, [["", "", "", "", ""]]);
}
await put("'CHECK A PERSON'!B1", [[""]]);
await settle();
const after = await get("'LIVE STOCK'!A2:H2");
check("shelf restored after cleanup", num(after[0][7]), num(shelfA));

console.log(`\n${fail === 0 ? "ALL PASS" : "FAILURES"}  ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
