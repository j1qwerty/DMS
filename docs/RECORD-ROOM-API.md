# Record room API changes

The physical feature flag and existing location permissions continue to apply. Hierarchy remains room (0), section (1), almirah (2), rack/shelf (3).

## Existing and missing endpoints

| Endpoint | Access | Change |
|---|---|---|
| GET /api/locations | locations.view + physical | Existing flat response now includes aggregated assigned-file count, physical on-shelf count, estimated capacity and rack configuration coverage for every level. The frontend renders the hierarchy. |
| POST /api/locations | locations.manage + physical | Existing create/update accepts nullable integer capacity on racks only (1–1,000,000); null means unknown. Parent, department and level remain immutable on edit. |
| DELETE /api/locations/{id}?version={version} | locations.manage + physical | Previously missing. Deletes only an empty leaf location, with optimistic concurrency, department scope, no children (even inactive), and no record references (even soft deleted). No cascade. A 409 means reload or resolve dependencies. Audit event is appended. |

Each GET row has `place` (including `capacity`), `count` (assigned non-deleted records, including issued files), `occupied` (assigned and physically Available), `capacity` (sum of configured rack estimates only if all descendant racks have estimates; otherwise null), `racks`, and `configuredRacks`. Rack capacity is approximate, not an enforcement limit. Physical occupancy may change independently of the reserved assigned count. No estimate is invented for existing racks. Counts are grouped in SQL and rolled up across the hierarchy in memory. Existing rack `count` semantics remain compatible.

Apply the existing `--upgrade` command before deploying the new API to an existing database. Upgrade adds the nullable Place.Capacity column; fresh databases get it through EF. Back up first.

## Additional suggested endpoints (not required for this UI)

- GET /api/locations/{id}/records: optional paged descendant record lookup, scoped by department and records.view. Existing /api/records?shelf={id} supports single rack lookup.
- Location movement/archival workflow for relocating a whole subtree; currently parent and department changes intentionally remain prohibited. Do not cascade-delete or silently detach referenced records.
- Optional measured shelf space or dimensions for sites needing more than a file-count estimate.
