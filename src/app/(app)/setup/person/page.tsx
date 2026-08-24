import { redirect } from "next/navigation";

/**
 * The SID box on the Setup hub is a plain GET form, so it lands here with
 * `?sid=`. This turns that into the real URL.
 *
 * A form rather than a client component on purpose: it is one input and a
 * button, it must work before any JavaScript loads, and a bookmarked
 * /setup/person/99026 should keep working on its own.
 */
export default async function FindPersonPage({
  searchParams,
}: {
  searchParams: Promise<{ sid?: string }>;
}) {
  const { sid } = await searchParams;
  const trimmed = sid?.trim() ?? "";

  if (trimmed === "") redirect("/setup");
  redirect(`/setup/person/${encodeURIComponent(trimmed)}`);
}
