import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Plus,
  Replace,
  RotateCw,
  Trash2,
  Undo2,
  Redo2,
  FileUp,
  RefreshCw,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Action,
  Button,
  ErrorBox,
  Field,
  Form,
  Header,
  Load,
  Modal,
  Select,
  cache,
  invalidate,
  message,
  request,
  save,
  t,
  useApp,
  useParamsState,
  useRead,
} from './core';
import PageStrip from './PageStrip';
import type { Detail, Asset } from './records';
type Sheet = { key: string; file: number; page: number; turn: number; mode: string };
type FitMode = 'none' | 'width' | 'height';
type Draft = { pages: Sheet[]; version: number; dirty: boolean; undo: boolean; redo: boolean };
type Operation = {
  action: string;
  index?: number;
  to?: number;
  mode?: string;
  source?: number;
  first?: number;
  last?: number;
};
function paperRatio(code?: string, turns = 0) {
  const c = (code || '').toUpperCase();
  const base =
    c === 'LETTER'
      ? 8.5 / 11
      : c === 'LEGAL'
        ? 8.5 / 14
        : c === 'A3'
          ? 297 / 420
          : c === 'A5'
            ? 148 / 210
            : 210 / 297;
  return turns % 180 !== 0 ? 1 / base : base;
}
function Image({
  sheet,
  large = false,
  original = false,
  paperCode,
  compare = false,
  zoom = 1,
  fitMode = 'none',
}: {
  sheet: Sheet;
  large?: boolean;
  original?: boolean;
  paperCode?: string;
  compare?: boolean;
  zoom?: number;
  fitMode?: FitMode;
}) {
  const ref = useRef<HTMLSpanElement>(null),
    [visible, set] = useState(large);
  const [naturalRatio, setNaturalRatio] = useState<number>();
  useEffect(() => {
    if (visible || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) set(true);
      },
      { rootMargin: '200px' },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible]);
  const path =
    '/files/' +
    sheet.file +
    '/render/' +
    sheet.page +
    '?width=' +
    (large ? 1400 : 280) +
    '&mode=' +
    (original ? 'original' : sheet.mode);
  const query = useQuery({
    queryKey: ['sheet-image', path],
    queryFn: () => request<Blob>(path, 'GET', undefined, true, true),
    enabled: visible,
    staleTime: Infinity,
    gcTime: 60000,
  });
  const [url, show] = useState('');
  useEffect(() => {
    if (!query.data) return;
    const u = URL.createObjectURL(query.data);
    show(u);
    return () => URL.revokeObjectURL(u);
  }, [query.data]);
  const turns = original ? 0 : sheet.turn;
  const sideRotated = turns % 180 !== 0;
  const effectiveRatio =
    naturalRatio != null
      ? sideRotated
        ? 1 / naturalRatio
        : naturalRatio
      : paperRatio(paperCode, turns);
  const fitClass =
    fitMode === 'width'
      ? ' fit-width'
      : fitMode === 'height'
        ? ' fit-height'
        : zoom > 1
          ? ' zoomed'
          : '';
  const stageClass = large
    ? 'stage-image' +
      (effectiveRatio < 1 ? ' portrait' : ' landscape') +
      (compare ? ' comparing' : '') +
      fitClass
    : 'thumbnail';
  const box = (
    <span
      ref={ref}
      className={stageClass}
      style={
        {
          '--page-ratio': String(effectiveRatio),
          '--stage-zoom': String(zoom),
        } as React.CSSProperties
      }
    >
      {query.isError ? (
        <ErrorBox error={query.error} retry={() => void query.refetch()} />
      ) : url ? (
        <img
          draggable={false}
          src={url}
          alt={t('Page ', 'पृष्ठ ') + sheet.page}
          className={sideRotated ? 'rotated-side' : undefined}
          style={{ transform: turns ? 'rotate(' + turns + 'deg)' : undefined }}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0)
              setNaturalRatio(img.naturalWidth / img.naturalHeight);
          }}
        />
      ) : (
        <small>…</small>
      )}
    </span>
  );
  if (!large) return box;
  return (
    <div
      className={
        'stage-well' +
        (compare ? ' comparing' : '') +
        fitClass
      }
    >
      {box}
    </div>
  );
}
async function source(record: Detail, file: File, studioFile: number, edit: Operation) {
  const raw = await file.arrayBuffer();
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
  const key = crypto.randomUUID(),
    path = '/records/' + record.id + '/uploads/' + key;
  let offset = 0;
  while (offset < file.size) {
    const piece = file.slice(offset, offset + 2097152);
    offset = (await request<{ offset: number }>(path + '?offset=' + offset, 'PUT', piece)).offset;
  }
  return request<Draft>(path + '/finish', 'POST', {
    studioFile,
    edit,
    name: file.name,
    bytes: file.size,
    sha,
    mime: file.type,
    version: record.version,
    batchId: record.batchId,
    sourceOnly: true,
  });
}
export default function Studio({
  file,
  record,
  close,
  published,
}: {
  file: Asset;
  record: Detail;
  close: () => void;
  published: (id: number) => void;
}) {
  const url = '/files/' + file.id + '/studio';
  const query = useRead<Draft>(url);
  return (
    <Load query={query}>
      {(draft) => (
        <Layout
          draft={draft}
          file={file}
          record={record}
          close={close}
          published={published}
          url={url}
        />
      )}
    </Load>
  );
}
function Layout({
  draft,
  file,
  record,
  close,
  published,
  url,
}: {
  draft: Draft;
  file: Asset;
  record: Detail;
  close: () => void;
  published: (id: number) => void;
  url: string;
}) {
  const { can, user, catalog } = useApp();
  const mapSize = catalog.masters.find((m) => m.group === 'Size' && m.code === 'A0')?.id;
  const { params, change } = useParamsState();
  const selected = Math.max(0, Math.trunc(Number(params.get('sheet')) || 1) - 1);
  const select = (i: number) => change({ sheet: i + 1 }, false);
  const [dialog, set] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [compare, toggle] = useState(false),
    [zoom, setZoom] = useState(1),
    [fitMode, setFitMode] = useState<FitMode>('none');
  const [src, choose] = useState(''),
    [upload, pick] = useState<File>(),
    [requestId, reset] = useState(() => crypto.randomUUID());
  const index = Math.min(selected, draft.pages.length - 1),
    page = draft.pages[index];
  const fileFor = (id: number) => record.files.find((f) => f.id === id);
  const sizeCodeFor = (id: number) =>
    catalog.masters.find((m) => m.id === (fileFor(id)?.size ?? file.size))?.code;
  const activePaperCode = sizeCodeFor(page.file);
  const ready = draft.pages.every((s) => {
    const f = fileFor(s.file);
    return (
      f?.state === 'Completed' || (f?.sourceOnly && f.state === 'Failed' && f.progress === f.count)
    );
  });
  const failed = record.files.filter(
    (f) => f.state === 'Failed' && draft.pages.some((p) => p.file === f.id),
  );
  const [frozen, freeze] = useState({
    version: draft.version,
    recordVersion: record.version,
    index,
  });
  const open = (name: string) => {
    freeze({ version: draft.version, recordVersion: record.version, index });
    choose('');
    pick(undefined);
    set(name);
  };
  async function apply(
    op: Operation,
    focus = index,
    snapshot = { version: draft.version, recordVersion: record.version, index },
    imported?: File,
  ) {
    if (busy) return;
    wait(true);
    fail('');
    try {
      const edit = { ...snapshot, ...op };
      const result = imported
        ? await source(record, imported, file.id, edit)
        : await request<Draft>(url, 'PUT', edit);
      cache.setQueryData(['api', url], result);
      change({ sheet: Math.max(0, Math.min(focus, result.pages.length - 1)) + 1 }, false, true);
      reset(crypto.randomUUID());
      set('');
      await invalidate();
    } catch (e) {
      fail(message(e));
      if (dialog) throw e;
    } finally {
      wait(false);
    }
  }
  const move = (from: number, to: number) => void apply({ action: 'move', index: from, to }, to);
  return (
    <div className="stack">
      <Header
        title={t('Edit pages', 'पृष्ठ संपादन')}
        sub={
          file.name + ' · v' + file.edition + ' · ' + draft.pages.length + ' ' + t('pages', 'पृष्ठ')
        }
      >
        <Button disabled={busy} variant="outline" onClick={close}>
          {t('Back to record', 'अभिलेख पर लौटें')}
        </Button>
        {can('studio.publish') && (
          <Button disabled={busy || !ready} onClick={() => open('publish')}>
            <FileUp />
            {t('Publish new PDF', 'नया PDF प्रकाशित करें')}
          </Button>
        )}
      </Header>
      <section className="card stack">
        <div className="spread">
          <p aria-live="polite">
            {busy
              ? t('Saving layout…', 'क्रम सहेजा जा रहा है…')
              : draft.dirty
                ? t(
                    'Draft saved. The current PDF stays unchanged until you publish.',
                    'प्रारूप सहेजा गया। प्रकाशन तक मौजूदा PDF सुरक्षित है।',
                  )
                : t('Current edition', 'मौजूदा संस्करण')}
          </p>
          <div className="row">
            <Button
              disabled={busy || !draft.undo}
              variant="ghost"
              onClick={() => void apply({ action: 'undo' })}
            >
              <Undo2 />
              {t('Undo', 'पूर्ववत')}
            </Button>
            <Button
              disabled={busy || !draft.redo}
              variant="ghost"
              onClick={() => void apply({ action: 'redo' })}
            >
              <Redo2 />
              {t('Redo', 'फिर करें')}
            </Button>
            <Button
              disabled={busy || !draft.dirty}
              variant="outline"
              onClick={() => {
                if (confirm(t('Discard layout changes?', 'क्रम के बदलाव छोड़ें?')))
                  void apply({ action: 'reset' }, 0);
              }}
            >
              {t('Reset layout', 'मूल क्रम')}
            </Button>
          </div>
        </div>
        {error && <ErrorBox error={error} retry={() => void invalidate()} />}
        {failed.map((f) => (
          <div key={f.id} className="warningbar">
            {f.name} · {f.error || t('Recognition failed', 'पाठ पहचान विफल')}
            {can('documents.retry') && (
              <Action
                variant="outline"
                run={() =>
                  save('/files/' + f.id + '/retry', {
                    version: f.version,
                    recordVersion: record.version,
                  })
                }
              >
                {t('Retry OCR', 'OCR फिर करें')}
              </Action>
            )}
          </div>
        ))}
        {!ready && !failed.length && (
          <div className="spread">
            <p>
              {t(
                'Waiting for inserted source pages to finish indexing.',
                'जोड़े गए पृष्ठों की पहचान हो रही है।',
              )}
            </p>
            <Action variant="outline" run={invalidate}>
              <RefreshCw />
              {t('Refresh', 'ताज़ा करें')}
            </Action>
          </div>
        )}
        <PageStrip
          pages={draft.pages}
          index={index}
          move={move}
          select={select}
          disabled={busy}
          aspectRatio={paperRatio(activePaperCode, page.turn)}
          id={(s) => s.key}
          render={(s) => <Image sheet={s} paperCode={sizeCodeFor(s.file)} />}
        />
        <div className="row">
          <Button
            disabled={busy || index === 0}
            variant="outline"
            aria-label={t('Move earlier', 'पहले करें')}
            onClick={() => move(index, index - 1)}
          >
            <ArrowLeft />
          </Button>
          <Button
            disabled={busy || index === draft.pages.length - 1}
            variant="outline"
            aria-label={t('Move later', 'बाद में करें')}
            onClick={() => move(index, index + 1)}
          >
            <ArrowRight />
          </Button>
          <Button disabled={busy} variant="soft" onClick={() => open('insert')}>
            <Plus />
            {t('Insert before', 'पहले जोड़ें')}
          </Button>
          <Button disabled={busy} variant="soft" onClick={() => open('append')}>
            <Plus />
            {t('Append', 'अंत में जोड़ें')}
          </Button>
          <Button disabled={busy} variant="outline" onClick={() => open('replace')}>
            <Replace />
            {t('Replace', 'बदलें')}
          </Button>
          <Button
            disabled={busy}
            variant="outline"
            onClick={() => void apply({ action: 'duplicate' }, index + 1)}
          >
            <Copy />
            {t('Duplicate', 'प्रतिलिपि')}
          </Button>
          <Button
            disabled={busy}
            variant="outline"
            onClick={() => void apply({ action: 'rotate' })}
          >
            <RotateCw />
            {t('Rotate', 'घुमाएँ')}
          </Button>
          <Button
            disabled={busy || draft.pages.length === 1}
            variant="ghost"
            onClick={() => {
              if (confirm(t('Remove this page from the draft?', 'प्रारूप से यह पृष्ठ हटाएँ?')))
                void apply({ action: 'remove' });
            }}
          >
            <Trash2 />
            {t('Remove', 'हटाएँ')}
          </Button>
        </div>
        <div className="spread">
          <b>
            {index + 1} / {draft.pages.length} · {fileFor(page.file)?.name} ·{' '}
            {t('Source page ', 'मूल पृष्ठ ') + page.page}
          </b>
          <div className="row">
            <div className="row studio-zoom">
              <Button
                variant="outline"
                className="icon"
                disabled={fitMode === 'none' && zoom <= 0.5}
                aria-label={t('Zoom out', 'छोटा करें')}
                title={t('Zoom out', 'छोटा करें')}
                onClick={() => {
                  setFitMode('none');
                  setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
                }}
              >
                <ZoomOut size={15} />
              </Button>
              <span className="studio-zoom-label">
                {fitMode === 'width'
                  ? t('Fit W', 'चौड़ाई')
                  : fitMode === 'height'
                    ? t('Fit H', 'ऊँचाई')
                    : `${Math.round(zoom * 100)}%`}
              </span>
              <Button
                variant="outline"
                className="icon"
                disabled={fitMode === 'none' && zoom >= 3}
                aria-label={t('Zoom in', 'बड़ा करें')}
                title={t('Zoom in', 'बड़ा करें')}
                onClick={() => {
                  setFitMode('none');
                  setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
                }}
              >
                <ZoomIn size={15} />
              </Button>
              <Button
                variant={fitMode !== 'none' ? 'primary' : 'outline'}
                aria-pressed={fitMode !== 'none'}
                title={
                  fitMode === 'none'
                    ? t('Fit width', 'पूरी चौड़ाई फ़िट करें')
                    : fitMode === 'width'
                      ? t('Fit height', 'पूरी ऊँचाई फ़िट करें')
                      : t('Reset to default size', 'सामान्य आकार पर लौटें')
                }
                onClick={() => {
                  setFitMode((m) => (m === 'none' ? 'width' : m === 'width' ? 'height' : 'none'));
                  setZoom(1);
                }}
              >
                <Maximize2 size={14} />
                {fitMode === 'width'
                  ? t('Fit width', 'चौड़ाई फ़िट')
                  : fitMode === 'height'
                    ? t('Fit height', 'ऊँचाई फ़िट')
                    : t('Fit', 'फ़िट')}
              </Button>
            </div>
            <label className="row">
              <input type="checkbox" checked={compare} onChange={(e) => toggle(e.target.checked)} />
              {t('Compare original', 'मूल से तुलना')}
            </label>
            <Select
              disabled={busy}
              value={page.mode}
              aria-label={t('Enhancement', 'सुधार')}
              onChange={(e) => void apply({ action: 'enhance', mode: e.target.value })}
              items={[
                ['original', t('Original', 'मूल')],
                ['contrast', t('Contrast', 'कंट्रास्ट')],
                ['gray', t('Grayscale', 'ग्रे')],
                ['bw', t('Black & white', 'श्वेत श्याम')],
              ]}
            />
          </div>
        </div>
        <div className={compare ? 'grid2 studio-compare' : ''}>
          {compare && (
            <Image
              key={'original' + page.key}
              sheet={page}
              large
              original
              compare
              zoom={zoom}
              fitMode={fitMode}
              paperCode={activePaperCode}
            />
          )}
          <Image
            key={page.key + page.mode}
            sheet={page}
            large
            compare={compare}
            zoom={zoom}
            fitMode={fitMode}
            paperCode={activePaperCode}
          />
        </div>
      </section>
      {dialog === 'publish' ? (
        <Modal
          title={
            t('Publish edition ', 'प्रकाशित संस्करण ') +
            (file.edition + 1) +
            ' · ' +
            draft.pages.length +
            t(' pages', ' पृष्ठ')
          }
          close={() => set('')}
        >
          <Form
            confirmText={t(
              'Publish a new PDF and submit it for review?',
              'नया PDF प्रकाशित करके समीक्षा हेतु भेजें?',
            )}
            action={t('Publish', 'प्रकाशित करें')}
            submit={async (d) => {
              const result = await save<{ id: number; edition: number }>(
                '/files/' + file.id + '/publish',
                {
                  ...frozen,
                  request: requestId,
                  compress: d.has('compress'),
                  reason: d.get('reason'),
                },
              );
              toast.success(t('Published edition ', 'प्रकाशित संस्करण ') + result.edition);
              published(result.id);
            }}
          >
            <p>
              {t(
                'Existing editions remain searchable and downloadable. The new PDF requires review and the record returns to capture.',
                'पुराने संस्करण खोज और डाउनलोड के लिए उपलब्ध रहेंगे। नए PDF की समीक्षा आवश्यक है।',
              )}
            </p>
            <Field label={t('What changed?', 'क्या बदला?')}>
              <textarea name="reason" required />
            </Field>
            <label className="row">
              <input type="checkbox" name="compress" />
              {t('Compress by rendering pages as smaller images', 'पृष्ठ छोटे चित्रों में संपीड़ित करें')}
            </label>
            {!draft.dirty && file.mime === 'application/pdf' && (
              <small>
                {t('Make a layout change or select compression first.', 'पहले क्रम बदलें या संपीड़न चुनें।')}
              </small>
            )}
          </Form>
        </Modal>
      ) : (
        dialog && (
          <Modal
            title={
              dialog === 'replace'
                ? t('Replace page ', 'पृष्ठ बदलें ') + (index + 1)
                : t('Add pages', 'पृष्ठ जोड़ें')
            }
            close={() => set('')}
          >
            <Form
              action={dialog === 'replace' ? t('Replace', 'बदलें') : t('Add pages', 'पृष्ठ जोड़ें')}
              disabled={busy || (!src && !upload)}
              confirmText={
                dialog === 'replace'
                  ? t('Replace the selected draft page?', 'चयनित पृष्ठ बदलें?')
                  : undefined
              }
              submit={async (d) => {
                if (record.version !== frozen.recordVersion || draft.version !== frozen.version)
                  throw Error(
                    t('The record changed. Reopen this dialog.', 'अभिलेख बदल गया। फिर खोलें।'),
                  );
                if (upload && (!upload.size || upload.size > user.maxBytes))
                  throw Error(t('File too large', 'फ़ाइल बहुत बड़ी है'));
                await apply(
                  {
                    action: dialog,
                    source: src ? Number(src) : undefined,
                    first: Number(d.get('first')),
                    last: Number(d.get('last')) || undefined,
                  },
                  dialog === 'append' ? draft.pages.length : index,
                  frozen,
                  src ? undefined : upload,
                );
              }}
            >
              <Field label={t('From an existing file', 'मौजूदा फ़ाइल से')}>
                <Select
                  placeholder={t('Choose a file', 'फ़ाइल चुनें')}
                  value={src}
                  onChange={(e) => {
                    choose(e.target.value);
                    pick(undefined);
                  }}
                  items={record.files
                    .filter((f) => (f.size === mapSize) === (file.size === mapSize))
                    .map((f) => [
                      f.id,
                      f.name +
                        (f.sourceOnly ? t(' · Source', ' · स्रोत') : ' · v' + f.edition) +
                        ' · ' +
                        f.count,
                    ])}
                />
              </Field>
              {!src && can('documents.capture') && (
                <Field label={t('Or upload PDF or scans', 'या PDF या स्कैन अपलोड करें')}>
                  <input
                    type="file"
                    accept={user.types
                      .split(',')
                      .map((v) => '.' + v)
                      .join(',')}
                    onChange={(e) => pick(e.target.files?.[0])}
                  />
                </Field>
              )}
              <div className="grid2">
                <Field label={t('First page', 'पहला पृष्ठ')}>
                  <input type="number" name="first" min={1} defaultValue={1} required />
                </Field>
                <Field label={t('Last page', 'अंतिम पृष्ठ')}>
                  <input type="number" name="last" min={1} placeholder={t('To end', 'अंत तक')} />
                </Field>
              </div>
            </Form>
          </Modal>
        )
      )}
    </div>
  );
}
