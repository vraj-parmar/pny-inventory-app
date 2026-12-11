# 11 — Flow: Transit tracking

The internal team's view of props and costumes moving across the world, ending in
Paris where they are counted and given a place in the tent.

Satisfies FR-06, FR-80 to FR-86, FR-92. Restricted to users with **both-gender
access** ([12](../12-access-control.md)).

---

## The simplification

Items originate in four places and converge on Paris. Tracking every possible
movement would produce a system nobody updates. The brief simplifies it deliberately,
and this design keeps that simplification:

```mermaid
flowchart LR
    AMD[India] -->|arrival recorded at London| LDN[London]
    AMD -->|arrival recorded at Paris only| PAR[Paris]
    RBV[the US] -->|treated as arrival at London| LDN
    LDN -->|the tracked leg| PAR
    PAR --> REC[Receiving: count + rack/row/box]
```

**Three tracked legs, and nothing else** (FR-81):

| Leg | What is recorded |
|---|---|
| `ARRIVE_LONDON` | Stock reaching London, whatever it travelled on |
| `LONDON_TO_PARIS` | The main leg — departure and arrival |
| `ARRIVE_PARIS` | Direct arrivals, e.g. India → Paris |

USA → London is not tracked separately; those items are recorded on arrival at London
(A-10). India → Paris direct is recorded only on arrival in Paris (A-11). Both
simplifications exist because the intermediate detail changes no decision anyone
makes.

`OUTBOUND_FROM_PARIS` uses the same model in reverse for the journey home (FR-86).

---

## Shipments carry quantities

A `Shipment` is one journey — a container, a van, an air consignment, a hand-carry
(FR-82). Its `ShipmentLine`s say which items and how many.

**Quantities, not booleans (D9).** v1 modelled transit as two flags per item, so an
item was either fully shipped or not shipped at all, and a split consignment could
not be represented. Half of a costume set going on one van and half on the next is
ordinary here.

An item can appear on any number of shipments. Its position is the sum of its lines,
not a single flag.

---

## The flow

```mermaid
stateDiagram-v2
    [*] --> PLANNED : create shipment + manifest
    PLANNED --> DEPARTED : confirm departure
    DEPARTED --> ARRIVED : confirm arrival
    ARRIVED --> RECEIVED : count and assign locations
    DEPARTED --> PLANNED : undo
    ARRIVED --> DEPARTED : undo
```

### Planning

Create the shipment with a reference, mode, leg and planned dates, then add its
manifest — item and expected quantity per line.

Planned dates are a **forecast, freely editable**. Setting a departure date offers a
default arrival five days later; it is a suggestion that stays editable, not a link
between the two fields.

### Departure and arrival (FR-83)

Two confirmations, each recording **who** and **when** (FR-92). Both are reversible
while the shipment has not moved on: a departure can be un-confirmed only if the
shipment has not arrived, and an arrival only if it has not been received.

**You cannot have arrived without having left**, enforced server-side inside the
transaction as well as by a disabled control. v1 enforced exactly this and for the
same reason — people mis-tick, and undo has to be safe.

Every confirmation and every un-confirmation is audited.

### Receiving in Paris (FR-84) — the important one

This is where the digital record meets the physical tent, and it is the only part of
transit tracking the event genuinely cannot open without.

For each line:

1. **Count what actually arrived** → `receivedQty`.
2. If it differs from `expectedQty`, a **discrepancy note is required** (FR-85). A
   silent difference is the beginning of a stock count nobody trusts.
3. **Assign the location** — rack, row, box — for the item.

On completion the shipment becomes `RECEIVED` and the counted stock exists in the
tent: `Item.totalQty` reflects what is really there, and `rack`/`rowLetter`/`box` say
where.

**`RECEIVED` is terminal.** Movement confirmations are just ticks and undoing them is
harmless, but receiving has set real quantities and real locations. Unwinding it
would silently alter tent stock underneath live loans, so corrections go through an
explicit, audited stock adjustment (`ITEM_STOCK_ADJUSTED`) instead.

---

## The transit board

One screen, mobile-first, for the logistics team.

**Stat tiles**, each counting **items** rather than summed quantities — an item with
1,500 units is one item, matching what the tile filters to — with the unit total
alongside:

| Tile | Meaning |
|---|---|
| At London | Arrived at London, not yet departed |
| In transit | Departed, not yet arrived |
| In Paris | Arrived, awaiting receiving |
| Received | Counted and located |
| Not yet arrived | Anything not fully in Paris |

Tapping a tile filters the list; tapping it again clears the filter.

Below: a **search field**, then shipments with their lines, each showing planned
dates, actual confirmations and per-line received counts. Discrepancies are called
out, not buried.

Items with **no location set after receiving** get their own alert. That item will
appear on a pick-list saying "location not set" and send a volunteer wandering.

---

## Access (FR-06)

`transit.view`, `transit.manage` and `receiving.perform` require the `LOGISTICS`
role or above **and** a gender scope of `BOTH`. Items are not gendered, so partial
scope has no meaning here — this is a scope requirement rather than a role one, and
the service layer checks it explicitly.

---

## Timing reality

Transit tracking is scheduled **last** (week 4), which means most inbound shipping
will already have happened. This is a deliberate, accepted trade-off — see
[19-delivery-plan.md](../19-delivery-plan.md).

Its value is therefore:

1. **Receiving** — pulled forward to **week 1**, because the tent cannot open without
   locations. This is the part that is genuinely urgent.
2. An after-the-fact record of what arrived from where.
3. The **outbound journey** after the event, which has not happened yet and is where
   full tracking earns its place.

If week 4 runs short, transit tracking beyond receiving is the designated cut line.

---

## Edge cases

| Case | Behaviour |
|---|---|
| Item split across shipments | Normal. Position is the sum of its lines |
| Received more than expected | Allowed with a required note. The count is the truth |
| Received fewer than expected | Allowed with a required note; the shortfall is visible on the board |
| Item on a manifest that does not exist yet | Created first — receiving assigns location to a real item |
| Arrival un-confirmed after receiving | Refused. `RECEIVED` is terminal |
| Departure un-confirmed after arrival | Refused until the arrival is un-confirmed |
| Two people receive the same shipment at once | Row-locked per line; the second sees the first's counts |
| Item arrives with no location assigned | Flagged on the board and on any pick-list that includes it |
| Direct India → Paris shipment | `ARRIVE_PARIS` leg, arrival and receiving only, no departure step |

## What must not happen

- Transit modelled as per-item booleans
- A quantity discrepancy accepted without a note
- Receiving being reversible in place
- A gender-scoped user managing shipments
- Stock existing in the tent without a location and without an alert
