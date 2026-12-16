import { describe, expect, it, afterEach } from 'vitest';
import { reordered } from '../src/PageStrip';
import {
  buildRoomTree,
  formatPlaceSummary,
  occupancyTier,
  packPlaceMeta,
  parsePlaceMeta,
  type Locations,
} from '../src/roomLayout';
import { statusTone, t, message } from '../src/core';

// The helpers below cover the pure logic behind the Record Room UI changes:
// page reordering in the studio strip, location tree roll-ups, occupancy tier
// coloring, pastel badge tones, and language switching.

describe('PageStrip.reordered · edit-pages reordering', () => {
  it('moves a page earlier and later within bounds', () => {
    expect(reordered([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
    expect(reordered([1, 2, 3], 0, 2)).toEqual([2, 3, 1]);
  });
  it('returns the original array for out-of-range moves', () => {
    expect(reordered([1, 2, 3], -1, 1)).toEqual([1, 2, 3]);
    expect(reordered([1, 2, 3], 0, 3)).toEqual([1, 2, 3]);
    expect(reordered([], 0, 0)).toEqual([]);
  });
});

describe('statusTone · pastel badge tones for record-room states', () => {
  it('maps record room states to the expected pastel family', () => {
    expect(statusTone('Verified')).toBe('emerald');
    expect(statusTone('Issued')).toBe('amber');
    expect(statusTone('Partially returned')).toBe('amber');
    expect(statusTone('Overdue')).toBe('rose');
    expect(statusTone('Returned')).toBe('teal');
    expect(statusTone('Available')).toBe('teal');
  });
  it('is case-insensitive and falls back to slate', () => {
    expect(statusTone('  OVERDUE ')).toBe('rose');
    expect(statusTone('Unknown state')).toBe('slate');
  });
});

describe('t · language switching', () => {
  const original = document.documentElement.lang;
  afterEach(() => {
    document.documentElement.lang = original;
  });
  it('returns English unless the document language is Hindi', () => {
    document.documentElement.lang = 'en';
    expect(t('Records', 'अभिलेख')).toBe('Records');
    document.documentElement.lang = 'hi';
    expect(t('Records', 'अभिलेख')).toBe('अभिलेख');
  });
});

describe('message · API error surface', () => {
  it('keeps the real API error message instead of a canned suffix', () => {
    expect(message(new Error('File DEMO-RR-003 is currently Issued and cannot be issued'))).toBe(
      'File DEMO-RR-003 is currently Issued and cannot be issued',
    );
    expect(message('plain string')).toBe('plain string');
    expect(message({ nested: true })).toBe('[object Object]');
  });
});

function place(
  id: number,
  name: string,
  level: number,
  parent: number | null,
  layout = '',
  code = '',
  capacity?: number,
) {
  return {
    id,
    name,
    department: 1,
    level,
    parent,
    state: 'Active',
    layout,
    code,
    version: 1,
    capacity,
  };
}

describe('buildRoomTree · locations roll-up and occupancy', () => {
  it('counts rooms, sections, almirahs, shelves and occupied files up the tree', () => {
    const rows: Locations = [
      // Room 1
      { place: place(1, 'Archive room', 0, null, '{"building":"Block A"}'), count: 0 },
      { place: place(2, 'Section A', 1, 1), count: 0 },
      { place: place(3, 'Almirah A1', 2, 2, '{"capacity":40}'), count: 0 },
      { place: place(4, 'Shelf A1-1', 3, 3), count: 12 },
      { place: place(5, 'Shelf A1-2', 3, 3), count: 8 },
      // Room 2 with no children
      { place: place(6, 'Empty room', 0, null), count: 0 },
    ];
    const tree = buildRoomTree(rows);
    expect(tree.rooms.map((r) => r.place.name)).toEqual(['Archive room', 'Empty room']);
    const room = tree.byId.get(1)!;
    expect(room.sectionsCount).toBe(1);
    expect(room.almirahsCount).toBe(1);
    expect(room.shelvesCount).toBe(2);
    expect(room.occupied).toBe(20);
    expect(room.capacity).toBe(40);
    expect(room.pct).toBe(50);
    expect(tree.totals.rooms).toBe(2);
    expect(tree.totals.occupied).toBe(20);
    expect(tree.totals.capacity).toBe(40);
    expect(tree.totals.pct).toBe(50);
  });
  it('marks an empty room with no children as zero occupancy', () => {
    const rows: Locations = [
      { place: place(6, 'Empty room', 0, null, '{"building":"Block B"}'), count: 0 },
    ];
    const tree = buildRoomTree(rows);
    const room = tree.rooms[0];
    expect(room.occupied).toBe(0);
    expect(room.capacity).toBe(0);
    expect(room.pct).toBe(0);
    expect(room.children).toHaveLength(0);
    expect(formatPlaceSummary(room.place)).toBe('Block B');
  });
});

describe('occupancyTier · almirah coloring thresholds', () => {
  it('classifies occupancy into the legend buckets', () => {
    expect(occupancyTier(0, 0)).toBe('empty');
    expect(occupancyTier(0, 100)).toBe('good');
    expect(occupancyTier(69, 100)).toBe('good');
    expect(occupancyTier(70, 100)).toBe('warn');
    expect(occupancyTier(89, 100)).toBe('warn');
    expect(occupancyTier(90, 100)).toBe('full');
    expect(occupancyTier(100, 100)).toBe('full');
  });
});

describe('packPlaceMeta · location metadata round-trip', () => {
  it('packs and reads back placement metadata', () => {
    const layout = packPlaceMeta({ code: 'R-01', building: 'Block A', floor: '2', capacity: 80, x: 2, y: 3, w: 2 });
    const meta = parsePlaceMeta({ layout, code: 'R-01', capacity: 80 });
    expect(meta.code).toBe('R-01');
    expect(meta.building).toBe('Block A');
    expect(meta.floor).toBe('2');
    expect(meta.capacity).toBe(80);
    expect(meta.x).toBe(2);
    expect(meta.y).toBe(3);
    expect(meta.w).toBe(2);
    expect(formatPlaceSummary({ layout, code: 'R-01', capacity: 80 })).toBe('Block A · 2');
  });
  it('drops empty and invalid values and yields an empty layout string', () => {
    expect(packPlaceMeta({ code: '  ', building: '', note: '' })).toBe('');
    expect(packPlaceMeta({ note: 'corner cabinet' })).toBe('corner cabinet');
    expect(packPlaceMeta({ capacity: -5, x: -1, w: 0 })).toBe('');
  });
});
