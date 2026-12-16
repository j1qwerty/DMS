import { openDB } from 'idb';
import { request } from './core';
import { toast } from 'sonner';
type Event = {
  owner: number;
  record: number;
  key: string;
  action: string;
  position: number;
  destination?: number;
  count: number;
  occurred: string;
};
const events = openDB('fresh-capture-events', 1, {
  upgrade(db) {
    db.createObjectStore('outbox', { keyPath: 'key' });
  },
});
const sending = new Set<string>();
export async function flush(owner: number) {
  if (!navigator.onLine) return;
  const db = await events;
  const items = (await db.getAll('outbox')) as Event[];
  for (const item of items.sort((a, b) => a.occurred.localeCompare(b.occurred))) {
    if (item.owner !== owner || sending.has(item.key)) continue;
    sending.add(item.key);
    try {
      await request('/records/' + item.record + '/capture-events', 'POST', item);
      await db.delete('outbox', item.key);
    } catch {
      break;
    } finally {
      sending.delete(item.key);
    }
  }
}
export function captureEvent(
  owner: number,
  record: number,
  action: string,
  position: number,
  count: number,
  destination?: number,
) {
  const item: Event = {
    owner,
    record,
    key: crypto.randomUUID(),
    action,
    position,
    count,
    destination,
    occurred: new Date().toISOString(),
  };
  void events
    .then((db) => db.add('outbox', item))
    .then(() => flush(owner))
    .catch(() => toast.error('Unable to save the capture activity.'));
}
