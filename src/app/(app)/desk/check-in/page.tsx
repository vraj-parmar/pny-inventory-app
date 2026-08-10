import { redirect } from "next/navigation";

import { CheckInFlow } from "@/components/desk/check-in-flow";
import { hasCapability } from "@/lib/capabilities";
import { requireUser } from "@/lib/service";

export const metadata = { title: "Check in · PNY Inventory" };

export default async function CheckInPage() {
  const user = await requireUser();
  if (!hasCapability(user, "desk.checkin")) redirect("/");

  return <CheckInFlow />;
}
