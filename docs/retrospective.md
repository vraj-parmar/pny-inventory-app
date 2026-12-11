# Retrospective

What worked, what broke, and what I would change. Written in December 2026,
three months after the event, while bringing the project back to life as a
portfolio piece.

## The shape of it

- **Built:** 9 August to 7 September 2026, 126 commits, by one developer.
- **Pivot:** on 23 August (49 commits that day) the domain was rebuilt
  around **events, boxes and bags**. The original design had groups,
  international transit tracking and a backup spreadsheet; the event needed
  boxes packed in advance and collected by group leads. Transit, groups, the
  Sheet mirror and reconciliation were removed rather than carried along.
- **Used:** on the two main event days, Procession Day (2 September) and
  Parade Day (5 September).
- **Scale:** around 1,000 people a day checked items out and back in. Many
  collected on behalf of friends and family, so the number of people who
  wore what the desk handed out was higher still.
- **Not at the desk:** larger props were never lent out. They were dropped
  off at the start of each day and collected by hand at the end, with no risk
  of them walking off, so the app deliberately left them out: tracking them
  would have added work at the desk for no protection.

## What worked

- **Writing the rules down first.** Every invariant names the failure behind
  it, so a rule was hard to "simplify" away by accident.
- **Recording which loan a return repays, at the moment of return.** v1
  guessed at read time, which is how people were told they owed things they
  had already handed back. Writing the link down when it happens makes that
  impossible by construction, not by care.
- **Integration tests against a real Postgres, including races.** The
  end-of-day race that invented stock (`verified: 4, pending: -2`) was caught
  by a test before it reached the desk.
- **Local Postgres for development and tests.** Moving them off the hosted
  database cut the test suite from about 100 seconds to about 17, and stopped
  a test run keeping a billed database awake.

## What broke, or nearly did

- **The scope moved under the build.** Half the specification (transit,
  groups, the backup Sheet) was replaced two weeks before the event. The
  rebuild worked, but the docs were never brought back in line, which is why
  the specification needed archiving afterwards.
- **Cost-driven changes mid-build.** The backup Sheet sync went from every
  two hours to manual on 16 August, because each run woke the hosted
  database. Nothing refreshed it unless someone pressed the button.
- **Two desk bugs that only end-to-end tests found**, after the event:
  - straight after confirming, the screen jumped to "a collection is already
    open… never finished", and the volunteer had to press *Open it* to carry
    on;
  - when two desks raced for the same box, the loser was told stock had run
    out instead of "already collected".

## What I would change

- **End-to-end tests from the first desk screen**, not after the event. The
  service tests proved the rules; only a browser test could see that the
  screen threw the volunteer out of their own flow.
- **Keep the specification in step with each pivot**, the same day: an
  archive folder and a "what was actually built" page cost an hour.
- **CI from day one.** The project had none during the event.
