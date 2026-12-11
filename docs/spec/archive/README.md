# Archive: specified, then replaced or removed

These documents were part of the original specification, written before the
event. In the reset of 2026-08-23 (commit `e83a1dd`) the domain was rebuilt
around boxes and bags, and some features were removed rather than carried
across. They are kept because the design reasoning in them is still part of
the project's history. **None of them describes the app as it is now.**

| Document | What happened |
|---|---|
| [10: PNY groups](10-flow-pny-groups.md) | Groups were replaced by **boxes**: a group lead collects a packed box. The rules that survived are invariants 13a to 13f in [../invariants.md](../../invariants.md). |
| [11: Transit](11-flow-transit.md) | International transit tracking and Paris receiving were removed (migration `20260823010000_remove_transit`). |
| [17: Backup and exports](17-backup-and-exports.md) | The Google Sheet mirror, its endpoint and the restore procedure were removed. The one export that was built is described in [../17-exports.md](../17-exports.md). |
