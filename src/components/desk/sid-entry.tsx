"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { findPersonAction } from "@/app/(app)/actions";
import { IssueTemporarySid } from "@/components/temporary-person";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";

/**
 * The front door.
 *
 * ONE FIELD, because at the desk there is one thing worth knowing before
 * anything else: who is standing here. The old app asked a volunteer to choose
 * "check out" or "check in" first — a decision made with no information, by
 * somebody with a queue in front of them, and wrong about half the time for
 * anyone who is both collecting and returning.
 *
 * So this asks for the SID and nothing else. What happens next is worked out
 * from what that person is due and what they are holding, on the person screen.
 *
 * Autofocused, numeric keypad, submit on Enter: the fast path is type-and-go
 * with one thumb, and everything else on this screen is subordinate to it.
 */
export function SidEntry({ canIssueTemporary }: { canIssueTemporary: boolean }) {
  const router = useRouter();
  const [sid, setSid] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  /**
   * Only after a lookup has actually failed.
   *
   * Issuing a temporary ID is an exception to "the directory is authoritative",
   * and an exception offered before the rule has been tried is just a second
   * front door. The moment it becomes reasonable is the moment the SID is not
   * there, so that is the only moment it appears.
   */
  const [issuing, setIssuing] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const value = sid.trim();
    if (value === "") return;

    startTransition(async () => {
      setError(null);
      /**
       * Resolved on the SERVER before navigating. A bad SID has to fail here,
       * on the screen the volunteer is already looking at — bouncing them to a
       * person page that then says "not found" costs a navigation and reads
       * like the app lost somebody.
       */
      const result = await findPersonAction(value);
      if (!result.ok) {
        setError(result.message);
        setNotFound(result.code === "NOT_FOUND");
        return;
      }
      router.push(`/person/${encodeURIComponent(result.data.sid)}`);
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <label htmlFor="sid" className="block text-sm font-medium text-ink">
        Who is here?
      </label>

      <input
        id="sid"
        name="sid"
        value={sid}
        onChange={(event) => {
          setSid(event.target.value);
          // Clear the block the moment they start fixing it, so a stale error
          // never sits over a field that is now correct.
          if (error) {
            setError(null);
            setNotFound(false);
          }
        }}
        // The only field on the page, and the reason the page exists.
        autoFocus
        autoComplete="off"
        inputMode="numeric"
        enterKeyHint="go"
        placeholder="SID"
        aria-invalid={error !== null}
        aria-describedby={error ? "sid-error" : undefined}
        className="tabular h-16 w-full rounded-control border-2 border-line bg-surface px-4 text-center text-3xl font-semibold tracking-wide text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none"
      />

      {error && (
        <Notice id="sid-error" role="alert">
          {error}
        </Notice>
      )}

      {!issuing && (
        <Button
          type="submit"
          size="lg"
          block
          disabled={pending || sid.trim() === "" || error !== null}
        >
          {pending ? "Looking up…" : "Find them"}
        </Button>
      )}

      {/* The exception, offered only once the rule has been tried and failed,
          and only to somebody allowed to make it. */}
      {notFound && canIssueTemporary && !issuing && (
        <div className="rounded-card border border-line bg-surface p-4">
          <p className="text-sm font-medium text-ink">Not in the directory?</p>
          <p className="mt-1 text-sm text-ink-soft">
            Issue them a temporary ID and carry straight on to collecting. It
            needs a name, a country and a contact number.
          </p>
          <Button variant="outline" block className="mt-3" onClick={() => setIssuing(true)}>
            Issue a temporary ID
          </Button>
        </div>
      )}

      {issuing && (
        <IssueTemporarySid onIssued={(issued) => router.push(`/person/${issued}`)} />
      )}
    </form>
  );
}
