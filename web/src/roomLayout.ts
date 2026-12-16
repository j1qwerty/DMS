export type Place = {
  id: number;
  name: string;
  department: number;
  level: number;
  parent: number | null;
  state: string;
  layout: string;
  version: number;
  code?: string;
  capacity?: number;
};

export type LocationRow = {
  place: Place;
  count: number;
  directCount?: number;
  occupied?: number;
  capacity?: number;
};

export type Locations = LocationRow[];

export type PlaceMeta = {
  code: string;
  building: string;
  floor: string;
  capacity: number;
  x: number | null;
  y: number | null;
  w: number | null;
  h: number | null;
  note: string;
};

export type RoomNode = {
  row: LocationRow;
  place: Place;
  meta: PlaceMeta;
  occupied: number;
  capacity: number;
  pct: number;
  children: RoomNode[];
  shelvesCount: number;
  almirahsCount: number;
  sectionsCount: number;
};

export function parsePlaceMeta(place: Pick<Place, 'layout' | 'code' | 'capacity'>): PlaceMeta {
  const base: PlaceMeta = {
    code: place.code?.trim() ?? '',
    building: '',
    floor: '',
    capacity: typeof place.capacity === 'number' && place.capacity > 0 ? place.capacity : 0,
    x: null,
    y: null,
    w: null,
    h: null,
    note: '',
  };
  const raw = (place.layout ?? '').trim();
  if (!raw) return base;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<Record<keyof PlaceMeta, unknown>>;
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
      return {
        code: base.code || (typeof parsed.code === 'string' ? parsed.code.trim() : ''),
        building: typeof parsed.building === 'string' ? parsed.building.trim() : '',
        floor: typeof parsed.floor === 'string' ? parsed.floor.trim() : '',
        capacity:
          base.capacity > 0
            ? base.capacity
            : typeof parsed.capacity === 'number' && parsed.capacity > 0
              ? Math.round(parsed.capacity)
              : 0,
        x: num(parsed.x),
        y: num(parsed.y),
        w: num(parsed.w),
        h: num(parsed.h),
        note: typeof parsed.note === 'string' ? parsed.note.trim() : '',
      };
    } catch {
      /* fallback to plain layout string */
    }
  }
  return { ...base, note: raw };
}

export function packPlaceMeta(meta: Partial<PlaceMeta>): string {
  const clean: Record<string, string | number> = {};
  if (meta.code?.trim()) clean.code = meta.code.trim();
  if (meta.building?.trim()) clean.building = meta.building.trim();
  if (meta.floor?.trim()) clean.floor = meta.floor.trim();
  if (typeof meta.capacity === 'number' && meta.capacity > 0)
    clean.capacity = Math.round(meta.capacity);
  if (typeof meta.x === 'number' && Number.isFinite(meta.x) && meta.x >= 0) clean.x = meta.x;
  if (typeof meta.y === 'number' && Number.isFinite(meta.y) && meta.y >= 0) clean.y = meta.y;
  if (typeof meta.w === 'number' && Number.isFinite(meta.w) && meta.w > 0) clean.w = meta.w;
  if (typeof meta.h === 'number' && Number.isFinite(meta.h) && meta.h > 0) clean.h = meta.h;
  if (meta.note?.trim()) clean.note = meta.note.trim();
  const keys = Object.keys(clean);
  if (keys.length === 0) return '';
  if (keys.length === 1 && keys[0] === 'note') return String(clean.note);
  return JSON.stringify(clean);
}

export function formatPlaceSummary(place: Pick<Place, 'layout' | 'code' | 'capacity'>): string {
  const meta = parsePlaceMeta(place);
  const parts = [meta.building, meta.floor, meta.note].filter(Boolean);
  return parts.join(' · ');
}

export function buildRoomTree(rows: Locations): {
  rooms: RoomNode[];
  byId: Map<number, RoomNode>;
  totals: {
    rooms: number;
    sections: number;
    almirahs: number;
    shelves: number;
    occupied: number;
    capacity: number;
    pct: number;
  };
} {
  const byId = new Map<number, RoomNode>();
  for (const row of rows) {
    const meta = parsePlaceMeta(row.place);
    const direct = row.directCount ?? row.count ?? 0;
    byId.set(row.place.id, {
      row,
      place: row.place,
      meta,
      occupied: row.occupied ?? direct,
      capacity: row.capacity ?? meta.capacity,
      pct: 0,
      children: [],
      shelvesCount: row.place.level === 3 ? 1 : 0,
      almirahsCount: row.place.level === 2 ? 1 : 0,
      sectionsCount: row.place.level === 1 ? 1 : 0,
    });
  }

  const roots: RoomNode[] = [];
  for (const node of byId.values()) {
    const parent = node.place.parent != null ? byId.get(node.place.parent) : undefined;
    if (parent) parent.children.push(node);
    else if (node.place.level === 0) roots.push(node);
  }

  const sortNodes = (list: RoomNode[]) => {
    list.sort((a, b) => a.place.name.localeCompare(b.place.name, undefined, { numeric: true }));
    for (const item of list) sortNodes(item.children);
  };
  sortNodes(roots);

  const roll = (node: RoomNode): void => {
    if (node.children.length === 0) {
      const direct = node.row.directCount ?? node.row.occupied ?? node.row.count ?? 0;
      const ownCap =
        node.row.capacity && node.row.capacity > 0 ? node.row.capacity : node.meta.capacity;
      node.occupied = direct;
      node.capacity = Math.max(0, ownCap);
      node.pct =
        node.capacity > 0 ? Math.min(100, Math.round((node.occupied / node.capacity) * 100)) : 0;
      return;
    }
    for (const child of node.children) roll(child);
    const childOccupied = node.children.reduce((sum, c) => sum + c.occupied, 0);
    const childCapacity = node.children.reduce((sum, c) => sum + c.capacity, 0);
    const ownOccupied = node.row.directCount ?? 0;
    const apiOccupied = node.row.occupied ?? 0;
    node.occupied = Math.max(apiOccupied, ownOccupied + childOccupied);
    const explicitCap =
      node.row.capacity && node.row.capacity > 0 ? node.row.capacity : node.meta.capacity;
    node.capacity = childCapacity > 0 ? childCapacity : Math.max(0, explicitCap);
    node.pct =
      node.capacity > 0 ? Math.min(100, Math.round((node.occupied / node.capacity) * 100)) : 0;
    node.sectionsCount =
      (node.place.level === 1 ? 1 : 0) + node.children.reduce((sum, c) => sum + c.sectionsCount, 0);
    node.almirahsCount =
      (node.place.level === 2 ? 1 : 0) + node.children.reduce((sum, c) => sum + c.almirahsCount, 0);
    node.shelvesCount =
      (node.place.level === 3 ? 1 : 0) + node.children.reduce((sum, c) => sum + c.shelvesCount, 0);
  };
  for (const r of roots) roll(r);

  const totals = {
    rooms: roots.length,
    sections: roots.reduce((s, r) => s + r.sectionsCount, 0),
    almirahs: roots.reduce((s, r) => s + r.almirahsCount, 0),
    shelves: roots.reduce((s, r) => s + r.shelvesCount, 0),
    occupied: roots.reduce((s, r) => s + r.occupied, 0),
    capacity: roots.reduce((s, r) => s + r.capacity, 0),
    pct: 0,
  };
  totals.pct =
    totals.capacity > 0 ? Math.min(100, Math.round((totals.occupied / totals.capacity) * 100)) : 0;

  return { rooms: roots, byId, totals };
}

export function occupancyTier(pct: number, capacity: number): 'empty' | 'good' | 'warn' | 'full' {
  if (capacity <= 0) return 'empty';
  if (pct >= 90) return 'full';
  if (pct >= 70) return 'warn';
  return 'good';
}
