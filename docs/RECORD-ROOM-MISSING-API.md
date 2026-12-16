# Record Room — Missing API Gaps & Specification (`api/` ↔ `web/`)

This document details all API and schema gaps identified in the v2 backend (`/api/Model.cs`, `/api/Physical.cs`, `/api/Setup.cs`, `/api/Reports.cs`) while building the visual hierarchical Record Room (`Room → Section → Almirah → Shelf`) in `/web/src/Physical.tsx`, along with the backend updates implemented and recommended next endpoints.

---

## 1. Summary of Missing Capabilities in Original v2 `/api`

| Area | Original v2 Behavior | Gap / Issue | Implemented Fix & Contract |
|------|---------------------|-------------|-----------------------------|
| **Place Schema (`Place`)** | Only had `Id, Department, Parent, Name, Level, State, Layout, Version, At`. | No numeric `Capacity` (approximate file capacity) and no short `Code` (`RM-01`, `AL-03`, `SH-02`). Non-shelf rows showed `0` / `—` occupancy. | Added `Place.Code` (`nvarchar(40)`) & `Place.Capacity` (`int`) in `/api/Model.cs` + idempotent `COL_LENGTH` DDL in `/api/Setup.cs`. |
| **Occupancy & Capacity Rollup** | `GET /api/locations` only counted `Records.Count(r => r.Shelf == p.Id && !r.Deleted)` per node, returning `0` for Rooms, Sections, and Almirahs. | Rooms, Sections, and Almirahs could not display aggregate occupancy (`occupied / capacity`) or utilization `%` without computing everything ad-hoc or guessing. | Upgraded `GET /api/locations` in `/api/Physical.cs` to compute bottom-up rolled-up `occupied`, `directCount`, and `capacity` for every Room, Section, Almirah, and Shelf. |
| **Edit Endpoint (`PUT`)** | Only `POST /api/locations` handled both create & edit (overloaded `Id > 0`). | Non-RESTful for clients expecting `PUT /api/locations/{id}`, and `Place` lacked `Code` & `Capacity` validation. | Extracted `SaveLocation(w, b)`, kept `POST /api/locations` and added `PUT /api/locations/{id:int}` with `Capacity >= 0` validation. |
| **Delete Endpoint (`DELETE`)** | No `DELETE /api/locations/{id}` existed in `/api/Physical.cs`. Users could only mark `State = 'Decommissioned'`. | Empty mistakenly created Rooms, Sections, Almirahs, or Shelves could never be removed cleanly from the database. | Added `DELETE /api/locations/{id:int}` with strict `409 Conflict` guards if child places or assigned records exist + operations log entry. |
| **Occupancy Report (`GET /api/reports/occupancy`)** | Projected only `Name`, `State`, `Layout`, `Count`. | Missing shelf `Code` and `Capacity` context in occupancy report rows and exports. | Updated `/api/Reports.cs` `"occupancy"` projection to include `Place.Code` and `Place.Capacity` in `Reference` / `Detail`. |

---

## 2. Database Schema Changes (`dbo.Places`)

Updated entity in `/api/Model.cs`:

```csharp
public class Place : Versioned
{
    public int Department { get; set; }
    public int? Parent { get; set; }
    public string Name { get; set; } = "";
    [MaxLength(40)] public string Code { get; set; } = "";
    public int Level { get; set; } // 0 = Room, 1 = Section, 2 = Almirah, 3 = Shelf
    public string State { get; set; } = "Active";
    public string Layout { get; set; } = "";
    public int Capacity { get; set; } // Approximate max files for Shelf (or fallback for parents)
}
```

Idempotent SQL Server upgrade added to `/api/Setup.cs` (`Setup.Upgrade`):

```sql
IF COL_LENGTH('dbo.Places','Capacity') IS NULL
    ALTER TABLE dbo.Places ADD Capacity int NOT NULL DEFAULT 0;
IF COL_LENGTH('dbo.Places','Code') IS NULL
    ALTER TABLE dbo.Places ADD Code nvarchar(40) NOT NULL DEFAULT '';
```

### Visual Layout JSON Convention (`Place.Layout`)
To store architectural room/almirah coordinates, building, and floor metadata cleanly without extra table churn—and stay compatible with legacy plain-text `Layout` values—`Place.Layout` supports structured JSON when visual metadata is set (with automatic plain-text fallback when a string does not start with `{`):

```json
{
  "code": "RM-01",
  "building": "Collectorate Annex",
  "floor": "Ground Floor",
  "capacity": 250,
  "x": 0,
  "y": 1,
  "w": 1,
  "note": "Climate controlled"
}
```

---

## 3. Endpoint Contracts

### `GET /api/locations`
- **Permission Gate**: `locations.view` (feature module: `physical`).
- **Response (`200 OK`)**: Array of location nodes ordered by `Level`, then `Name`:
```json
[
  {
    "place": {
      "id": 1,
      "department": 1,
      "parent": null,
      "name": "Main Vault",
      "code": "RM-01",
      "level": 0,
      "state": "Active",
      "layout": "{\"building\":\"HQ\",\"floor\":\"1st\"}",
      "capacity": 0,
      "version": 1,
      "at": "2026-04-01T10:00:00Z"
    },
    "count": 42,
    "directCount": 0,
    "occupied": 42,
    "capacity": 600
  }
]
```
- **Rollup Rules**:
  - `directCount`: active (non-deleted) `Records` assigned directly (`r.Shelf == p.Id`).
  - `occupied`: `directCount + sum(children.occupied)` across Levels `3 → 0`.
  - `capacity`: `sum(children.capacity)` when any child capacities are configured (`> 0`); otherwise falls back to `p.Capacity`.

### `POST /api/locations` & `PUT /api/locations/{id}`
- **Permission Gate**: `locations.manage` (feature module: `physical`).
- **Request Body**:
```json
{
  "id": 0,
  "version": 1,
  "department": 1,
  "parent": 5,
  "name": "Almirah A-02",
  "code": "AL-A2",
  "level": 2,
  "state": "Active",
  "capacity": 240,
  "layout": "{\"code\":\"AL-A2\",\"capacity\":240,\"x\":1,\"y\":0,\"w\":1}"
}
```
- **Validation Rules**:
  - `Name` required (trimmed, unique under same `(Department, Parent)`).
  - `Level` in `0..3` (`Parent` required when `Level > 0`, validated active at `Level - 1` within same `Department`).
  - `Capacity >= 0`.
  - `State` in `Active | Restricted | Maintenance | Inactive | Decommissioned`. When moving out of `Active`, rejects `"Location in use"` if records or active children exist.
  - On update (`id > 0`), enforces optimistic concurrency `Version` match.

### `DELETE /api/locations/{id}` *(New Endpoint)*
- **Permission Gate**: `locations.manage` (feature module: `physical`).
- **Guards & Errors**:
  - `404 Not Found`: Location `id` does not exist.
  - `403 Forbidden`: Outside user's scoped department (`w.Scope(p.Department)`).
  - `409 Conflict` (`"Remove child locations before deleting"`): Any `Place` row exists with `Parent == id`.
  - `409 Conflict` (`"Location has assigned records"`): Any `Entry` row (including soft-deleted pending retention purge, due to `DeleteBehavior.NoAction` FK) references `Shelf == id`.
- **Success (`200 OK`)**: Removes the `Place` row and writes `Operations.Event(w, "Location", id, p.Department, "Deleted", Pack(p))`.

---

## 4. Recommended Future Endpoints (Optional Enhancements)

These endpoints are **not blocking** current UI operation (all visual features already work cleanly via `/locations` and `/search?shelf={id}`), but are recommended when scaling above ~5,000 physical locations or adding richer floor-plan operations:

1. **`GET /api/locations/{id}/files?page=1&take=25`**
   - Direct shelf/almirah/section/room file listing with `number`, `title`, `physical` (`Available | Issued`), `position`, and active borrower receipt info without traversing `/records` filters.
2. **`PATCH /api/locations/layout-batch`**
   - Accept `{ updates: [{ id, version, x, y, w, h }] }` for drag-and-drop floor-map repositioning in a single transaction instead of calling `PUT /locations/{id}` per cabinet.
3. **`POST /api/locations/{id}/move`**
   - Safe re-parenting of an Almirah to another Section (or Shelf to another Almirah) within the same `Department` and `Level - 1` parent.

---

## 5. Live VPS Compatibility Note

Until the updated `/api` binary is built and deployed to `https://147.93.155.185:8443`, `/web/src/roomLayout.ts` and `/web/src/Physical.tsx` operate seamlessly against the currently running VPS API:
- Structured `code`, `building`, `floor`, `capacity`, `x`, `y`, `w`, and `note` are persisted inside `place.layout` JSON AND sent as top-level `code`/`capacity` fields.
- Bottom-up occupancy & approximate capacity rollups (`Room ← Section ← Almirah ← Shelf`) are computed identically client-side whenever the server returns flat shelf counts.
- Deleting an empty location invokes `DELETE /api/locations/{id}` first; if the live VPS returns `404`/`405` (prior to API redeployment), the UI prompts to mark the location `Decommissioned` via `POST /api/locations`.
