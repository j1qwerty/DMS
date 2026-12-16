import { useEffect, useRef, useState } from 'react';
import { persist, restore } from './drafts';
import { captureEvent } from './captureEvents';
import PageStrip, { reordered } from './PageStrip';
import { Link } from 'react-router-dom';
import { Camera, RotateCw, ArrowUp, ArrowDown, Copy, Trash2, Undo } from 'lucide-react';
import {
  Action,
  Button,
  ErrorBox,
  Field,
  Form,
  Header,
  Load,
  Select,
  Tip,
  message,
  t,
  useApp,
  useParamsState,
  useRead,
  type Page,
} from './core';
import { type Detail, type RecordRow } from './records';
import { enqueue, Queue } from './upload';
import {
  detect,
  makeScan,
  surface,
  asBlob,
  transform,
  full,
  type Scan,
  type Quad,
} from './imaging';

function CameraInput({ add }: { add: (files: Blob[]) => Promise<void> }) {
  const video = useRef<HTMLVideoElement>(null),
    [corners, set] = useState<Quad>(full),
    [error, fail] = useState('');
  useEffect(() => {
    let stopped = false,
      stream: MediaStream | undefined;
    void navigator.mediaDevices
      ?.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 3000 } },
        audio: false,
      })
      .then((s) => {
        if (stopped) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        video.current!.srcObject = s;
      })
      .catch(() =>
        fail(t('Camera unavailable. Choose a photo instead.', 'कैमरा उपलब्ध नहीं। फ़ोटो चुनें।')),
      );
    const timer = setInterval(() => {
      const v = video.current;
      if (v?.videoWidth) set(detect(v, v.videoWidth, v.videoHeight));
    }, 500);
    return () => {
      stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <div className="stack">
      {error ? (
        <ErrorBox error={error} />
      ) : (
        <>
          <div className="camera">
            <video ref={video} muted playsInline autoPlay />
            <Outline points={corners} />
          </div>
          <Action
            run={async () => {
              const v = video.current!;
              if (!v.videoWidth) throw Error(t('Camera not ready', 'कैमरा तैयार नहीं'));
              const c = surface(v.videoWidth, v.videoHeight);
              c.drawImage(v, 0, 0);
              await add([await asBlob(c.canvas)]);
            }}
          >
            <Camera />
            {t('Capture page', 'पृष्ठ लें')}
          </Action>
        </>
      )}
    </div>
  );
}
function Outline({
  points,
  change,
  commit,
}: {
  points: Quad;
  change?: (p: Quad) => void;
  commit?: () => void;
}) {
  const drag = useRef(-1);
  return (
    <svg
      className="corners"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      onPointerMove={(e) => {
        if (!change || drag.current < 0) return;
        const box = e.currentTarget.getBoundingClientRect(),
          next = structuredClone(points);
        const clamp = (n: number) => Math.max(0, Math.min(1, n));
        next[drag.current] = [
          clamp((e.clientX - box.left) / box.width),
          clamp((e.clientY - box.top) / box.height),
        ];
        change(next);
      }}
      onPointerUp={() => {
        if (drag.current >= 0) commit?.();
        drag.current = -1;
      }}
      onPointerCancel={() => (drag.current = -1)}
    >
      <polygon points={points.map((p) => p.map((n) => n * 100).join(',')).join(' ')} />
      {change &&
        points.map(([x, y], i) => (
          <circle
            key={i}
            cx={x * 100}
            cy={y * 100}
            r={2.6}
            tabIndex={0}
            aria-label={t('Corner ', 'कोना ') + (i + 1)}
            onKeyDown={(e) => {
              if (!e.key.startsWith('Arrow')) return;
              e.preventDefault();
              const copy = structuredClone(points);
              copy[i] = [
                Math.max(
                  0,
                  Math.min(
                    1,
                    x + (e.key === 'ArrowLeft' ? -0.01 : e.key === 'ArrowRight' ? 0.01 : 0),
                  ),
                ),
                Math.max(
                  0,
                  Math.min(1, y + (e.key === 'ArrowUp' ? -0.01 : e.key === 'ArrowDown' ? 0.01 : 0)),
                ),
              ];
              change(copy);
            }}
            onPointerDown={(e) => {
              e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
              drag.current = i;
            }}
          />
        ))}
    </svg>
  );
}
function Studio({ r }: { r: Detail }) {
  const { user, catalog } = useApp(),
    [pages, set] = useState<Scan[]>([]),
    [index, select] = useState(0),
    [show, camera] = useState(false);
  const [preview, render] = useState(''),
    [error, fail] = useState(''),
    [retake, replace] = useState(false),
    [insert, inserting] = useState(false);
  const [ready, loaded] = useState(false),
    [stored, acknowledge] = useState(false);
  const [snapshot, remember] = useState({ version: r.version, batchId: r.batchId });
  const conflict =
    pages.length > 0 && (snapshot.version !== r.version || snapshot.batchId !== r.batchId);
  useEffect(() => {
    let active = true;
    void restore(user.id, r.id)
      .then((draft) => {
        if (!active) {
          draft?.pages.forEach((p) => URL.revokeObjectURL(p.view));
          return;
        }
        if (draft) {
          urls.current.push(...draft.pages.map((p) => p.view));
          set(draft.pages);
          remember({ version: draft.version, batchId: draft.batchId });
        }
        loaded(true);
      })
      .catch((e) => fail(message(e)));
    return () => {
      active = false;
    };
  }, [user.id, r.id]);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    acknowledge(false);
    void persist(user.id, r.id, snapshot.version, snapshot.batchId, pages)
      .then(() => {
        if (active) acknowledge(true);
      })
      .catch((e) => {
        if (active) fail(message(e));
      });
    return () => {
      active = false;
    };
  }, [pages, ready, snapshot, r.id, user.id]);
  const log = (action: string, pos = index + 1, destination?: number, count = pages.length) =>
    captureEvent(user.id, r.id, action, pos, count, destination);
  const current = pages[index],
    urls = useRef<string[]>([]);
  const map = catalog.masters.some((m) => m.id === r.size && m.code === 'A0');
  useEffect(() => () => urls.current.forEach((v) => URL.revokeObjectURL(v)), []);
  useEffect(() => {
    if (!current) return;
    let stop = false;
    const timer = setTimeout(
      () =>
        void transform(current, 850)
          .then((canvas) => {
            if (!stop) render(canvas.toDataURL());
          })
          .catch((e) => fail(message(e))),
      160,
    );
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [current]);
  useEffect(() => {
    if (!pages.length || stored) return;
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [pages.length, stored]);
  async function add(files: Blob[]) {
    fail('');
    try {
      const scans: Scan[] = [];
      for (const blob of files) {
        if (blob.type === 'application/pdf') {
          const pdfjs = await import('pdfjs-dist');
          pdfjs.GlobalWorkerOptions.workerSrc = (
            await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
          ).default;
          const pdf = await pdfjs.getDocument({ data: await blob.arrayBuffer() }).promise;
          try {
            for (let p = 1; p <= pdf.numPages; p++) {
              const page = await pdf.getPage(p);
              const base = page.getViewport({ scale: 1 });
              const viewport = page.getViewport({
                  scale: Math.min(2, 2600 / Math.max(base.width, base.height)),
                }),
                ctx = surface(viewport.width, viewport.height);
              await page.render({ canvas: ctx.canvas, viewport }).promise;
              scans.push({
                ...(await makeScan(await asBlob(ctx.canvas))),
                mode: 'original',
                corners: full,
              });
            }
          } finally {
            await pdf.destroy();
          }
        } else scans.push(await makeScan(blob));
      }
      urls.current.push(...scans.map((x) => x.view));
      const list = [...pages];
      if (retake && current) {
        list.splice(index, 1, ...scans);
        replace(false);
      } else if (insert && current) {
        list.splice(index, 0, ...scans);
        inserting(false);
      } else {
        select(list.length);
        list.push(...scans);
      }
      if (!pages.length) remember({ version: r.version, batchId: r.batchId });
      acknowledge(false);
      log(
        retake ? 'replace' : insert ? 'insert' : 'import',
        retake || insert ? index + 1 : pages.length + 1,
        undefined,
        scans.length,
      );
      set(list);
      camera(false);
    } catch (e) {
      fail(message(e));
    }
  }
  function update(changes: Partial<Scan>) {
    if (changes.mode || changes.turns != null)
      log(changes.corners ? 'reset' : changes.mode ? 'enhance' : 'rotate');
    set(pages.map((p, i) => (i === index ? { ...p, ...changes } : p)));
  }
  function move(delta: number) {
    const list = [...pages];
    list.splice(index, 1);
    list.splice(index + delta, 0, current);
    log('move', index + 1, index + delta + 1);
    set(list);
    select(index + delta);
  }
  if (!ready)
    return error ? (
      <ErrorBox error={error} />
    ) : (
      <div className="skeleton">{t('Opening encrypted draft…', 'सुरक्षित प्रारूप खुल रहा है…')}</div>
    );
  if (map)
    return (
      <Link to={'/records/' + r.id}>
        {t('Use large-format map import', 'बड़े आकार के मानचित्र का आयात करें')}
      </Link>
    );
  return (
    <div className="stack">
      <div className="card stack">
        <div className="spread">
          <Link to={'/records/' + r.id}>
            {r.number} · {r.title}
          </Link>
          <b>
            {pages.length} {t('pages', 'पृष्ठ')}
          </b>
        </div>
        <div className="row">
          {pages.length > 0 && (
            <small>
              {stored
                ? t('Draft stored on this device', 'प्रारूप इस डिवाइस पर सहेजा गया')
                : t('Saving draft…', 'सहेजा जा रहा है…')}
            </small>
          )}
          <Button onClick={() => camera(!show)}>
            <Camera />
            {t('Camera', 'कैमरा')}
          </Button>
          <input
            aria-label={t('Import pages', 'पृष्ठ आयात')}
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            multiple
            onChange={(e) => {
              void add(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
          <Tip>
            {t(
              'Drag the corners to adjust the crop. The PDF includes source photos as attachments. Upload original PDFs separately to retain their text.',
              'कोनों से क्रॉप समायोजित करें। मूल फ़ोटो संलग्न हैं। मूल PDF को अलग से अपलोड करें।',
            )}
          </Tip>
        </div>
        {current && (
          <div className="row">
            <Button
              variant={insert ? 'soft' : 'outline'}
              onClick={() => {
                inserting(!insert);
                replace(false);
              }}
            >
              {t('Insert before', 'पहले जोड़ें')}
            </Button>
            <Button
              variant={retake ? 'soft' : 'outline'}
              onClick={() => {
                replace(!retake);
                inserting(false);
              }}
            >
              {t('Replace from file', 'फ़ाइल से बदलें')}
            </Button>
            {insert && (
              <small>
                {t('Next import goes before this page.', 'अगला आयात इस पृष्ठ से पहले होगा।')}
              </small>
            )}
          </div>
        )}
        {retake && (
          <p>{t('Next capture replaces the selected page.', 'अगली फ़ोटो चुना गया पृष्ठ बदलेगी।')}</p>
        )}
        {conflict && (
          <div className="warningbar stack">
            <p>
              {t(
                'The assignment or record changed. Review it before using this draft.',
                'कार्य या अभिलेख बदल गया है। इस प्रारूप का उपयोग करने से पहले जाँचें।',
              )}
            </p>
            <div className="row">
              {r.batchId === snapshot.batchId && (
                <Button
                  variant="outline"
                  onClick={() => {
                    if (
                      confirm(
                        t(
                          'Use these pages with the latest record revision?',
                          'इन पृष्ठों को नवीनतम संस्करण में उपयोग करें?',
                        ),
                      )
                    )
                      remember({ version: r.version, batchId: r.batchId });
                  }}
                >
                  {t('Use latest revision', 'नवीनतम संस्करण')}
                </Button>
              )}
              <Button
                variant="danger"
                onClick={() => {
                  if (confirm(t('Discard the saved pages?', 'सहेजे गए पृष्ठ हटाएँ?'))) {
                    set([]);
                    select(0);
                  }
                }}
              >
                {t('Discard draft', 'प्रारूप हटाएँ')}
              </Button>
            </div>
          </div>
        )}
        {show && <CameraInput add={add} />}
        {error && <ErrorBox error={error} />}
        {current && (
          <>
            <PageStrip
              pages={pages}
              index={index}
              select={select}
              id={(p) => p.id}
              move={(from, to) => {
                log('move', from + 1, to + 1);
                set(reordered(pages, from, to));
                select(to);
              }}
              render={(p) => (
                <img
                  draggable={false}
                  src={p.view}
                  alt=""
                  style={{ transform: 'rotate(' + p.turns * 90 + 'deg)' }}
                />
              )}
            />
            <div className="row">
              <Button
                variant="outline"
                disabled={!index}
                aria-label={t('Earlier', 'पहले')}
                onClick={() => move(-1)}
              >
                <ArrowUp />
              </Button>
              <Button
                aria-label={t('Later', 'बाद में')}
                variant="outline"
                disabled={index === pages.length - 1}
                onClick={() => move(1)}
              >
                <ArrowDown />
              </Button>
              <Button variant="outline" onClick={() => update({ turns: (current.turns + 1) % 4 })}>
                <RotateCw />
                {t('Rotate', 'घुमाएँ')}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  const list = [...pages];
                  list.splice(index + 1, 0, { ...current, id: crypto.randomUUID() });
                  set(list);
                  log('duplicate');
                  select(index + 1);
                }}
              >
                <Copy />
                {t('Duplicate', 'प्रतिलिपि')}
              </Button>
              <Button
                variant="outline"
                onClick={() => update({ mode: 'original', turns: 0, corners: full })}
              >
                <Undo />
                {t('Revert', 'पूर्ववत')}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  inserting(false);
                  replace(!retake);
                  camera(!retake);
                }}
              >
                {t('Retake', 'फिर लें')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (confirm(t('Remove this page?', 'पृष्ठ हटाएँ?'))) {
                    log('remove');
                    set(pages.filter((_, i) => i !== index));
                    select(Math.max(0, index - 1));
                  }
                }}
              >
                <Trash2 />
                {t('Remove', 'हटाएँ')}
              </Button>
            </div>
            <div className="grid2">
              <div className="camera">
                <img src={current.view} alt={t('Original', 'मूल')} />
                <Outline
                  points={current.corners}
                  commit={() => log('crop')}
                  change={(corners) => update({ corners })}
                />
              </div>
              <div className="stack">
                <Select
                  aria-label={t('Enhancement', 'सुधार')}
                  value={current.mode}
                  items={[
                    ['original', t('Original', 'मूल')],
                    ['contrast', t('Contrast', 'कंट्रास्ट')],
                    ['gray', t('Grayscale', 'ग्रे')],
                    ['bw', t('Black & white', 'श्वेत श्याम')],
                  ]}
                  onChange={(e) => update({ mode: e.target.value })}
                />
                {preview && <img src={preview} alt={t('Processed', 'संसाधित')} />}
              </div>
            </div>
            <Form
              disabled={conflict || !stored}
              action={t('Build PDF and queue upload', 'PDF बनाएँ और अपलोड करें')}
              submit={async (d) => {
                const { PDFDocument } = await import('pdf-lib'),
                  pdf = await PDFDocument.create();
                for (const scan of pages) {
                  const canvas = await transform(scan);
                  const jpeg = await pdf.embedJpg(
                    await (
                      await asBlob(canvas, 'image/jpeg', d.has('compress') ? 0.67 : 0.92)
                    ).arrayBuffer(),
                  );
                  const page = pdf.addPage([jpeg.width / 2, jpeg.height / 2]);
                  page.drawImage(jpeg, { width: page.getWidth(), height: page.getHeight() });
                  await pdf.attach(
                    await scan.original.arrayBuffer(),
                    scan.id + (scan.original.type === 'image/png' ? '.png' : '.jpg'),
                    { mimeType: scan.original.type },
                  );
                }
                const file = new File(
                  [new Uint8Array(await pdf.save())],
                  r.number + '-capture.pdf',
                  { type: 'application/pdf' },
                );
                if (file.size > user.maxBytes)
                  throw Error(
                    t('PDF exceeds upload limit. Split the capture.', 'PDF बड़ी है। पृष्ठ कम करें।'),
                  );
                await enqueue(
                  user.id,
                  r,
                  file,
                  null,
                  JSON.stringify(
                    pages.map(({ id, corners, mode, turns }) => ({ id, corners, mode, turns })),
                  ),
                );
                log('compose');
                await persist(user.id, r.id, snapshot.version, snapshot.batchId, []);
                set([]);
                select(0);
              }}
            >
              <label className="row">
                <input name="compress" type="checkbox" />
                {t('Compress processed pages', 'संसाधित पृष्ठ संपीड़ित करें')}
              </label>
            </Form>
          </>
        )}
      </div>
      <Queue />
    </div>
  );
}
export default function Capture() {
  const { params, change } = useParamsState(),
    id = Number(params.get('record')),
    batch = params.get('batch');
  const choices = useRead<Page<{ batch: { id: number; name: string } }>>(
    '/batches?mine=true&take=100',
  );
  const rows = useRead<Page<RecordRow>>(
    '/records?batch=' + batch + '&take=100',
    undefined,
    !!batch,
  );
  const record = useRead<Detail>('/records/' + id, undefined, !!id);
  return (
    <div className="stack">
      <Header
        title={t('Capture studio', 'स्कैन स्टूडियो')}
        sub={t(
          'Choose an assignment or open a record from the register.',
          'अपना बैच चुनें या रजिस्टर से अभिलेख खोलें।',
        )}
      />
      <div className="grid2">
        <Field label={t('My batches', 'मेरे बैच')}>
          <Select
            items={choices.data?.items.map(({ batch: b }) => [b.id, b.name]) ?? []}
            placeholder="—"
            value={batch ?? ''}
            onChange={(e) => change({ batch: e.target.value, record: '' })}
          />
        </Field>
        {batch && (
          <Field label={t('Record', 'अभिलेख')}>
            <Select
              items={rows.data?.items.map((r) => [r.id, r.number + ' · ' + r.title]) ?? []}
              placeholder="—"
              value={id || ''}
              onChange={(e) => change({ record: e.target.value })}
            />
          </Field>
        )}
      </div>
      {id ? <Load query={record}>{(r) => <Studio key={r.id} r={r} />}</Load> : <Queue />}
    </div>
  );
}
