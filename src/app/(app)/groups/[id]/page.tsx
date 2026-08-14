import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { GroupEditor } from "@/components/groups/group-editor";
import { hasCapability } from "@/lib/capabilities";
import { ServiceError } from "@/lib/errors";
import type { GroupDetail } from "@/lib/services/groups";
import { getGroup } from "@/lib/services/groups";
import { listItems } from "@/lib/services/items";
import { requireUser } from "@/lib/service";

export const metadata = { title: "Group · PNY Inventory" };

export default async function GroupPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();
  if (!hasCapability(user, "group.manage")) redirect("/");

  let group: GroupDetail;
  try {
    group = await getGroup(id);
  } catch (error) {
    // Out-of-scope and not-found are the same answer here as everywhere: a 404
    // either way, so nothing distinguishes "not yours" from "does not exist".
    if (error instanceof ServiceError && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  // 85 items, so the whole catalogue is a usable picker — no search needed.
  const items = await listItems({ sort: "code" });

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/groups"
        className="mb-4 inline-flex min-h-11 items-center text-sm font-medium text-brand"
      >
        ← All groups
      </Link>

      <GroupEditor
        group={group}
        items={items.map((item) => ({
          id: item.id,
          code: item.code,
          name: item.name,
          totalQty: item.totalQty,
        }))}
      />
    </div>
  );
}
