import { redirect } from "next/navigation";

import { CheckOutFlow } from "@/components/desk/check-out-flow";
import { hasCapability } from "@/lib/capabilities";
import { today } from "@/lib/dates";
import { requireUser } from "@/lib/service";

export const metadata = { title: "Check out · PNY Inventory" };

export default async function CheckOutPage() {
  const user = await requireUser();
  if (!hasCapability(user, "desk.checkout")) redirect("/");

  // Computed once per request, on the server, in the event timezone (NFR-12).
  return <CheckOutFlow today={today()} />;
}
