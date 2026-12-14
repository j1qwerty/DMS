import { openDB } from 'idb';
import type { Scan } from './imaging';
import { keyFor } from './upload';

type Sealed = { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };
type Snapshot = {
  version: number;
  batchId: number | null;
  pages: (Omit<Scan, 'original' | 'view'> & { type: string })[];
};
const db = openDB('fresh-private-drafts', 1, {
  upgrade(d) {
    d.createObjectStore('drafts');
    d.createObjectStore('pages');
  },
});
const tail = new Map<string, Promise<void>>();
const name = (user: number, id: number) => user + '/' + id;
async function seal(owner: number, bytes: ArrayBuffer): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return {
    iv,
    data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(owner), bytes),
  };
}
async function unseal(owner: number, encrypted: Sealed) {
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: encrypted.iv },
    await keyFor(owner),
    encrypted.data,
  );
}
export async function restore(owner: number, id: number) {
  const key = name(owner, id);
  await tail.get(key);
  const store = await db;
  const sealed = (await store.get('drafts', key)) as Sealed | undefined;
  if (!sealed) return null;
  const snapshot = JSON.parse(new TextDecoder().decode(await unseal(owner, sealed))) as Snapshot;
  const pages: Scan[] = [];
  for (const { type, ...page } of snapshot.pages) {
    const data = await unseal(owner, await store.get('pages', key + '/' + page.id));
    const original = new Blob([data], { type });
    pages.push({ ...page, original, view: URL.createObjectURL(original) });
  }
  return { ...snapshot, pages };
}
export function persist(
  owner: number,
  id: number,
  version: number,
  batchId: number | null,
  pages: Scan[],
) {
  const key = name(owner, id);
  const task = (tail.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const store = await db;
      const prefix = key + '/',
        range = IDBKeyRange.bound(prefix, prefix + '\uffff');
      const old = new Set(await store.getAllKeys('pages', range));
      const pending = new Map<string, Sealed>();
      const header: Snapshot = {
        version,
        batchId,
        pages: pages.map(({ id, corners, turns, mode, original }) => ({
          id,
          corners,
          turns,
          mode,
          type: original.type,
        })),
      };
      for (const p of pages) {
        const item = prefix + p.id;
        if (!old.delete(item)) pending.set(item, await seal(owner, await p.original.arrayBuffer()));
      }
      const head = await seal(owner, new TextEncoder().encode(JSON.stringify(header)).buffer);
      const tx = store.transaction(['drafts', 'pages'], 'readwrite');
      for (const [k, value] of pending) void tx.objectStore('pages').put(value, k);
      for (const k of old) void tx.objectStore('pages').delete(k);
      if (pages.length) void tx.objectStore('drafts').put(head, key);
      else void tx.objectStore('drafts').delete(key);
      await tx.done;
    });
  tail.set(key, task);
  return task;
}
