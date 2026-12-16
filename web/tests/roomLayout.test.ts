import { describe, expect, it } from 'vitest';
import {
  buildRoomTree,
  occupancyTier,
  packPlaceMeta,
  parsePlaceMeta,
  type Locations,
} from '../src/roomLayout';

describe('roomLayout helpers', () => {
  it('parses legacy plain-text layouts without losing data', () => {
    const meta = parsePlaceMeta({ layout: 'East Wing · Ground Floor', code: '', capacity: 0 });
    expect(meta.note).toBe('East Wing · Ground Floor');
    expect(meta.capacity).toBe(0);
    expect(meta.building).toBe('');
  });

  it('packs and parses structured metadata cleanly', () => {
    const packed = packPlaceMeta({
      code: 'RM-01',
      building: 'Annex',
      floor: '1st',
      capacity: 120,
      x: 2,
      y: 1,
      w: 2,
      note: 'Vault',
    });
    const parsed = parsePlaceMeta({ layout: packed });
    expect(parsed).toEqual({
      code: 'RM-01',
      building: 'Annex',
      floor: '1st',
      capacity: 120,
      x: 2,
      y: 1,
      w: 2,
      h: null,
      note: 'Vault',
    });
  });

  it('rolls up occupied file counts and approximate shelf capacities across the hierarchy', () => {
    const rows: Locations = [
      {
        place: {
          id: 1,
          name: 'Main Vault',
          department: 1,
          level: 0,
          parent: null,
          state: 'Active',
          layout: packPlaceMeta({ code: 'RM-1', building: 'HQ', floor: 'Ground' }),
          version: 1,
        },
        count: 0,
      },
      {
        place: {
          id: 2,
          name: 'Revenue Section',
          department: 1,
          level: 1,
          parent: 1,
          state: 'Active',
          layout: '',
          version: 1,
        },
        count: 0,
      },
      {
        place: {
          id: 3,
          name: 'Almirah A1',
          department: 1,
          level: 2,
          parent: 2,
          state: 'Active',
          layout: packPlaceMeta({ code: 'AL-1', x: 0, y: 0 }),
          version: 1,
        },
        count: 0,
      },
      {
        place: {
          id: 4,
          name: 'Shelf 1',
          department: 1,
          level: 3,
          parent: 3,
          state: 'Active',
          layout: packPlaceMeta({ code: 'SH-1', capacity: 50 }),
          version: 1,
        },
        count: 45,
      },
      {
        place: {
          id: 5,
          name: 'Shelf 2',
          department: 1,
          level: 3,
          parent: 3,
          state: 'Active',
          layout: packPlaceMeta({ code: 'SH-2', capacity: 50 }),
          version: 1,
        },
        count: 35,
      },
    ];

    const tree = buildRoomTree(rows);
    expect(tree.rooms).toHaveLength(1);
    const room = tree.rooms[0];
    expect(room.occupied).toBe(80);
    expect(room.capacity).toBe(100);
    expect(room.pct).toBe(80);
    expect(room.sectionsCount).toBe(1);
    expect(room.almirahsCount).toBe(1);
    expect(room.shelvesCount).toBe(2);
    expect(occupancyTier(room.pct, room.capacity)).toBe('warn');
    expect(occupancyTier(92, 100)).toBe('full');
    expect(occupancyTier(40, 100)).toBe('good');
    expect(occupancyTier(0, 0)).toBe('empty');
  });
});
