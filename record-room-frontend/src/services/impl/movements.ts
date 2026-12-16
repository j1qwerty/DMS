/**
 * Read-only projection over the movement events written by the write services.
 */

import type { MovementApi, MovementQuery, MovementPageQuery, Page } from '../contracts';
import { store } from '../store';
import type { MovementEvent } from '../../types';

const newestFirst = (a: MovementEvent, b: MovementEvent) =>
  b.at.localeCompare(a.at) || b.id.localeCompare(a.id, undefined, { numeric: true });

const searchText = (event: MovementEvent, fileNumbers: Map<string, string>) =>
  `${event.fileBarcode} ${event.fileNumber ?? fileNumbers.get(event.fileId) ?? ''} ${event.subject} ${event.actor} ${event.detail} ${event.from} ${event.to}`
    .toLowerCase();

export const movementsService: MovementApi = {
  async list(query: MovementQuery = {}) {
    const search = query.search?.trim().toLowerCase() ?? '';
    const state = store.getState();
    const fileNumbers = new Map(state.files.map((file) => [file.id, file.fileNumber]));
    const rows: MovementEvent[] = state.movements.filter((event) => {
      if (query.kind && query.kind !== 'All' && event.kind !== query.kind) return false;
      if (query.fileId && event.fileId !== query.fileId) return false;
      if (search && !searchText(event, fileNumbers).includes(search)) return false;
      return true;
    });
    rows.sort(newestFirst);
    return rows.slice(0, query.limit ?? 300);
  },

  async page(query: MovementPageQuery = {}): Promise<Page<MovementEvent>> {
    const search = query.search?.trim().toLowerCase() ?? '';
    const state = store.getState();
    const fileNumbers = new Map(state.files.map((file) => [file.id, file.fileNumber]));
    const rows = state.movements.filter((event) => {
      if (query.kind && query.kind !== 'All' && event.kind !== query.kind) return false;
      if (search && !searchText(event, fileNumbers).includes(search)) return false;
      return true;
    });
    rows.sort(newestFirst);
    const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 10)));
    const lastPage = Math.max(1, Math.ceil(rows.length / pageSize));
    const requestedPage = Math.floor(query.page ?? 1);
    const page = Math.min(lastPage, Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1));
    return {
      items: rows.slice((page - 1) * pageSize, page * pageSize),
      total: rows.length,
      page,
      pageSize,
      collectionTotal: state.movements.length,
      collectionTotalKind: 'measured',
    };
  },

  async recent(limit = 10) {
    return await movementsService.list({ limit });
  },
};
