import { SidEntry } from "@/components/desk/sid-entry";
import { Card } from "@/components/ui/card";
import { hasCapability } from "@/lib/capabilities";
import { requireCapability } from "@/lib/service";

/**
 * The desk.
 *
 * This used to be a dashboard of counts. Nobody opens this app to read a
 * number — they open it because somebody is standing in front of them — so the
 * SID box gets the whole screen and the counts are gone.
 */

export const metadata = { title: "Desk · PNY Inventory" };

export default async function DeskPage() {
  const actor = await requireCapability("person.lookup");
  const first = actor.name?.split(" ")[0];

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md flex-col justify-center px-4 py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          {first ? `Hello, ${first}` : "Desk"}
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          Type a SID. Collecting and returning both start here.
        </p>
      </header>

      <Card>
        <SidEntry canIssueTemporary={hasCapability(actor, "person.createTemporary")} />
      </Card>

      <p className="mt-4 text-center text-sm text-ink-faint">
        {actor.genderScope === "BOTH"
          ? "You can serve everybody."
          : `You are serving ${actor.genderScope === "GENTS" ? "gents" : "ladies"} only.`}
      </p>
    </div>
  );
}
