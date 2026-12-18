import { flush, captureEvent } from './captureEvents';
import { openDB } from 'idb';
import { useEffect, useState } from 'react';
import { CloudUpload } from 'lucide-react';
import { toast } from 'sonner';
import {
  Action,
  ErrorBox,
  Field,
  Form,
  Select,
  invalidate,
  message,
  request,
  t,
  useApp,
} from './core';
import type { Detail } from './records';

type Job = {
  key: string;
  owner: number;
  iv: Uint8Array<ArrayBuffer>;
  cipher: ArrayBuffer;
  state: string;
  progress: number;
  error?: string;
};
type Meta = {
  name: string;
  mime: string;
  bytes: number;
  sha: string;
  version: number;
  batchId: number | null;
  replaces: number | null;
  size?: number;
  provenance: string;
  id: number;
  number: string;
};
const db = openDB('fresh-vault', 1, {
  upgrade(d) {
    d.createObjectStore('jobs', { keyPath: 'key' });
    d.createObjectStore('keys');
  },
});
const changed = () => window.dispatchEvent(new Event('queuechange'));
export async function keyFor(owner: number) {
  const database = await db;
  const current = await database.get('keys', owner);
  if (current) return current as CryptoKey;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  try {
    await database.add('keys', key, owner);
    return key;
  } catch {
    return (await database.get('keys', owner)) as CryptoKey;
  }
}
async function store(job: Job) {
  await (await db).put('jobs', job);
  changed();
}
async function read(job: Job) {
  const clear = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: job.iv },
    await keyFor(job.owner),
    job.cipher,
  );
  const length = new DataView(clear).getUint32(0);
  const meta = JSON.parse(new TextDecoder().decode(clear.slice(4, 4 + length))) as Meta;
  return { meta, data: new Blob([clear.slice(4 + length)]) };
}
export async function enqueue(
  user: number,
  record: Pick<Detail, 'id' | 'number' | 'version' | 'batchId'>,
  file: File,
  replaces: number | null,
  provenance = '',
  size?: number,
) {
  const raw = await file.arrayBuffer(),
    sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
  const meta: Meta = {
    name: file.name,
    mime: file.type,
    bytes: file.size,
    sha,
    version: record.version,
    batchId: record.batchId,
    id: record.id,
    number: record.number,
    replaces,
    size,
    provenance,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(meta)),
    len = new DataView(new ArrayBuffer(4));
  len.setUint32(0, bytes.length);
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    key = await keyFor(user);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    await new Blob([len.buffer, bytes, raw]).arrayBuffer(),
  );
  await store({ key: crypto.randomUUID(), owner: user, iv, cipher, state: 'Queued', progress: 0 });
  void drain(user);
}
const running = new Set<string>();
let signedIn = 0;
async function send(job: Job) {
  if (running.has(job.key) || signedIn !== job.owner) return;
  running.add(job.key);
  try {
    const { meta, data } = await read(job),
      path = '/records/' + meta.id + '/uploads/' + job.key;
    const identity = await request<{ id: number }>('/me');
    if (identity.id !== job.owner) throw Error(t('Account changed', 'खाता बदला'));
    const state = await request<{ offset: number; complete: boolean }>(path);
    let offset = state.offset;
    if (!state.complete) {
      while (offset < data.size) {
        if (signedIn !== job.owner || !navigator.onLine) throw Error(t('Paused', 'रुका हुआ'));
        const chunk = data.slice(offset, offset + 2097152);
        offset = (await request<{ offset: number }>(path + '?offset=' + offset, 'PUT', chunk))
          .offset;
        job.state = 'Uploading';
        job.progress = Math.floor((offset * 100) / data.size);
        await store(job);
      }
      if (signedIn !== job.owner) throw Error('Paused');
      await request(path + '/finish', 'POST', meta);
    }
    await (await db).delete('jobs', job.key);
    changed();
    void invalidate();
    toast.success(meta.number + ' · ' + t('Upload complete', 'अपलोड पूर्ण'));
  } catch (e) {
    job.state = navigator.onLine ? 'Failed' : 'Paused';
    job.error = message(e);
    await store(job);
  } finally {
    running.delete(job.key);
  }
}
async function drain(owner: number) {
  if (!navigator.onLine) return;
  for (const job of (await (await db).getAll('jobs')) as Job[])
    if (job.owner === owner && job.state !== 'Failed') await send(job);
}
export function QueueAgent({ owner }: { owner: number }) {
  useEffect(() => {
    signedIn = owner;
    const run = () => {
      void flush(owner);
      void drain(owner);
    };
    run();
    window.addEventListener('online', run);
    return () => {
      signedIn = 0;
      window.removeEventListener('online', run);
    };
  }, [owner]);
  return null;
}
export function Queue() {
  const { user } = useApp(),
    [jobs, set] = useState<Job[]>([]),
    [error, fail] = useState('');
  useEffect(() => {
    const load = async () =>
      set(((await (await db).getAll('jobs')) as Job[]).filter((j) => j.owner === user.id));
    const update = () => void load().catch((e) => fail(message(e)));
    update();
    window.addEventListener('queuechange', update);
    return () => window.removeEventListener('queuechange', update);
  }, [user.id]);
  return (
    <>
      {error && <ErrorBox error={error} />}
      {jobs.map((j) => (
        <div className="stack" key={j.key}>
          <div className="spread">
            <small>
              {j.key.slice(0, 8)} · {j.state} · {j.progress}%
            </small>
            {j.state !== 'Uploading' && (
              <div className="row">
                <Action variant="outline" run={() => send(j)}>
                  {t('Retry', 'पुनः प्रयास')}
                </Action>
                <Action
                  variant="ghost"
                  ask={t('Discard this upload?', 'यह अपलोड हटाएँ?')}
                  run={async () => {
                    if (running.has(j.key)) return;
                    const { meta } = await read(j);
                    captureEvent(user.id, meta.id, 'cancel', 0, 0);
                    if (navigator.onLine)
                      await request('/records/' + meta.id + '/uploads/' + j.key, 'DELETE');
                    await (await db).delete('jobs', j.key);
                    changed();
                  }}
                >
                  {t('Cancel', 'रद्द करें')}
                </Action>
              </div>
            )}
          </div>
          <progress max="100" value={j.progress} />
          {j.error && <ErrorBox error={j.error} />}
        </div>
      ))}
    </>
  );
}
export function Upload({ record }: { record: Detail }) {
  const { user, flags, catalog, choices } = useApp(),
    [replacement, replace] = useState(''),
    [file, pick] = useState<File>(),
    [reset, clear] = useState(0);
  const map = catalog.masters.find((m) => m.group === 'Size' && m.code === 'A0')?.id;
  const sizes = choices('Size').filter(([id]) => flags.maps || id !== map);
  return (
    <>
      <Form
        action={t('Add to upload queue', 'अपलोड में जोड़ें')}
        disabled={!file}
        submit={async (d) => {
          if (!file) return;
          if (file.size > user.maxBytes || !file.size)
            throw Error(t('Check file size', 'आकार जाँचें'));
          const replaces = Number(d.get('replaces')) || null;
          if (
            replaces &&
            !confirm(
              t('Add a new version and retain the previous one?', 'पुराना संस्करण रखकर नया बनाएँ?'),
            )
          )
            return;
          await enqueue(user.id, record, file, replaces, '', Number(d.get('size')) || undefined);
          replace('');
          pick(undefined);
          clear(reset + 1);
        }}
      >
        <Field
          label={
            <span className="row">
              <CloudUpload />
              {t('Attach a file', 'फ़ाइल जोड़ें')} 
              {/* · {user.maxBytes / 1e6} MB */}
            </span>
          }
        >
          <input
            key={reset}
            type="file"
            required
            accept={user.types
              .split(',')
              .map((s) => '.' + s)
              .join(',')}
            onChange={(e) => pick(e.target.files?.[0])}
          />
        </Field>
        {file && (
          <div className="grid2">
            <Field label={t('Version', 'संस्करण')}>
              <Select
                name="replaces"
                value={replacement}
                onChange={(e) => replace(e.target.value)}
                placeholder={t('New file', 'नई फ़ाइल')}
                items={record.files
                  .filter((f) => f.current && (flags.maps || f.size !== map))
                  .map((f) => [
                    f.id,
                    t('Replace ', 'बदलें ') +
                      catalog.masters.find((m) => m.id === f.size)?.code +
                      ' · ' +
                      f.name,
                  ])}
              />
            </Field>
            {!replacement && (
              <Field label={t('Attachment size', 'संलग्न फ़ाइल का आकार')}>
                <Select
                  name="size"
                  required
                  defaultValue={
                    record.size === map && !flags.maps
                      ? sizes.find(([, v]) => v === 'A4')?.[0]
                      : record.size
                  }
                  items={sizes.map(([id, name]) => [
                    id,
                    id === map
                      ? t('Map · A0', 'मानचित्र · A0')
                      : t('Document · ', 'दस्तावेज़ · ') + name,
                  ])}
                />
                {flags.maps && (
                  <small>
                    {t(
                      'Choose Map · A0 to keep a large-format scan with this document.',
                      'इस दस्तावेज़ के साथ बड़ा स्कैन रखने के लिए मानचित्र · A0 चुनें।',
                    )}
                  </small>
                )}
              </Field>
            )}
          </div>
        )}
      </Form>
      <Queue />
    </>
  );
}
