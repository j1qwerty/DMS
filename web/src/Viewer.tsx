import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ChevronLeft,
  ChevronRight,
  Search,
  ZoomIn,
  ZoomOut,
  RotateCw,
  Maximize,
  Minimize,
  ArrowUp,
  ArrowDown,
  PencilLine,
  History,
  RefreshCw,
} from 'lucide-react';
import {
  Action,
  Button,
  ErrorBox,
  Form,
  fmt,
  Load,
  Modal,
  Select,
  request,
  save,
  t,
  useApp,
  useParamsState,
  useRead,
} from './core';
import { matches, highlights, withPageLines, type Word } from './matches';
import type { Detail, Asset } from './records';
GlobalWorkerOptions.workerSrc = worker;
type Leaf = {
  page: number;
  native: string;
  machine: string;
  correction: string | null;
  correctionBoxes: string | null;
  recognitionFailed: boolean;
  boxes: string;
  nativeBoxes: string;
  review: string;
  confidence: number;
  version: number;
};
function words(value?: string | null): Word[] {
  try {
    const parsed: unknown = JSON.parse(value ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (w): w is Word =>
        w !== null &&
        typeof w === 'object' &&
        typeof w.text === 'string' &&
        [w.x, w.y, w.w, w.h].every(Number.isFinite),
    );
  } catch {
    return [];
  }
}
function Marked({ text, phrase, current }: { text: string; phrase: string; current: number }) {
  const spans = matches(text, phrase);
  let offset = 0;
  return (
    <div className="transcript">
      {spans.map((range, i) => {
        const before = text.slice(offset, range.start);
        offset = range.end;
        return (
          <span key={i}>
            {before}
            <mark className={i === current ? 'selected' : ''}>
              {text.slice(range.start, range.end)}
            </mark>
          </span>
        );
      })}
      {text.slice(offset)}
    </div>
  );
}
function Canvas({
  pdf,
  page,
  zoom,
  rotation,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  zoom: number;
  rotation: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let disposed = false,
      cancel = () => {};
    void pdf
      .getPage(page)
      .then(async (p) => {
        if (disposed || !ref.current) return;
        const natural = p.getViewport({ scale: 1, rotation: p.rotate + rotation });
        const scale = Math.min(
          5200 / Math.max(natural.width, natural.height),
          Math.max(1450, zoom * 1300) / natural.width,
        );
        const viewport = p.getViewport({ scale, rotation: p.rotate + rotation });
        const canvas = ref.current;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const task = p.render({ canvas, viewport });
        cancel = () => task.cancel();
        await task.promise;
      })
      .catch((e) => {
        if (!disposed) setError(String(e));
      });
    return () => {
      disposed = true;
      cancel();
    };
  }, [pdf, page, zoom, rotation]);
  return error ? (
    <ErrorBox error={error} />
  ) : (
    <canvas ref={ref} aria-label={t('Original PDF page', 'मूल पीडीएफ पृष्ठ') + ' ' + page} />
  );
}
function PageImage({ blob }: { blob: Blob }) {
  const [src, set] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return <img src={src || undefined} alt={t('Scanned page', 'स्कैन पृष्ठ')} />;
}
function rotate(w: Word, angle: number): Word {
  if (angle === 90) return { ...w, x: 1 - w.y - w.h, y: w.x, w: w.h, h: w.w };
  if (angle === 180) return { ...w, x: 1 - w.x - w.w, y: 1 - w.y - w.h };
  if (angle === 270) return { ...w, x: w.y, y: 1 - w.x - w.w, w: w.h, h: w.w };
  return w;
}
export default function Viewer({
  record,
  file,
  map,
  editable,
}: {
  record: Detail;
  file: Asset;
  map: boolean;
  editable: boolean;
}) {
  const { params, change, dismiss } = useParamsState(),
    { can, label } = useApp();
  const phrase = params.get('q') ?? '',
    page = Math.min(file.count ?? 1, Math.max(1, Number(params.get('page')) || 1));
  const [zoom, magnify] = useState(map ? 1.35 : 1),
    [angle, turn] = useState(0),
    [wide, expand] = useState(false);
  const edit = params.get('ocrTab');
  const setEdit = (value: string) => change({ ocrTab: value }, false);
  const source = params.get('textSource');
  const [active, setActive] = useState(0);
  const wrapper = useRef<HTMLDivElement>(null);
  const base = '/files/' + file.id;
  const pdf = file.mime === 'application/pdf';
  const content = useQuery({
    queryKey: ['original', file.id, file.mime === 'image/tiff' ? page : 0],
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const blob = await request<Blob>(
        base + (file.mime === 'image/tiff' ? '/image/' + page : '/preview'),
        'GET',
        undefined,
        true,
        true,
      );
      return pdf ? await getDocument({ data: await blob.arrayBuffer() }).promise : blob;
    },
  });
  useEffect(() => {
    const d = content.data;
    return () => {
      if (d && !(d instanceof Blob)) void d.destroy();
    };
  }, [content.data]);
  const leaf = useRead<Leaf>(
    base + '/pages/' + page,
    file.state === 'Running' ? 5000 : undefined,
    file.progress >= page || file.state === 'Completed' || file.state === 'Failed',
  );
  const found = useRead<number[]>(
    base + '/matches?q=' + encodeURIComponent(phrase),
    undefined,
    !!phrase,
  );
  const data = leaf.data;
  const canEdit =
    editable &&
    file.current &&
    file.state === 'Completed' &&
    can('documents.correct') &&
    data?.review !== 'Approved';
  const sources = [
    {
      id: 'corrected',
      label: t('Corrected', 'संशोधित'),
      text: data?.correction ?? '',
      boxes: data?.correctionBoxes ?? (data?.machine ? data.boxes : data?.nativeBoxes),
    },
    {
      id: 'ocr',
      label: 'OCR',
      text: withPageLines(data?.machine ?? '', words(data?.boxes)),
      boxes: data?.boxes,
    },
    {
      id: 'native',
      label: t('PDF text', 'PDF पाठ'),
      text: withPageLines(data?.native ?? '', words(data?.nativeBoxes)),
      boxes: data?.nativeBoxes,
    },
  ].filter((s) => s.text);
  const selected =
    sources.find((s) => s.id === source) ??
    sources.find((s) => matches(s.text, phrase).length) ??
    sources[0];
  const hits = selected ? highlights(selected.text, phrase, words(selected.boxes)) : [];
  function move(p: number) {
    setActive(0);
    change({ page: p, textSource: '' }, false);
  }
  function next(delta: number) {
    const i = active + delta;
    if (i >= 0 && i < hits.length) {
      setActive(i);
      return;
    }
    const pages = found.data ?? [];
    const dest =
      delta > 0
        ? (pages.find((v) => v > page) ?? pages[0])
        : (pages.findLast((v) => v < page) ?? pages.at(-1));
    if (dest === page) setActive(delta > 0 ? 0 : Math.max(0, hits.length - 1));
    else if (dest) move(dest);
  }
  useEffect(() => {
    const node = wrapper.current;
    function reveal() {
      for (const [parent, mark] of [
        ['.paper-scroll', '.box.selected'],
        ['.transcript', 'mark.selected'],
      ]) {
        const scroller = node?.querySelector(parent),
          target = node?.querySelector(mark);
        if (!scroller || !target) continue;
        const s = scroller.getBoundingClientRect(),
          m = target.getBoundingClientRect();
        scroller.scrollBy({
          top: m.top - s.top - s.height / 2,
          left: m.left - s.left - s.width / 2,
        });
      }
    }
    const observer = new ResizeObserver(reveal);
    const paper = node?.querySelector('.paper');
    if (paper) observer.observe(paper);
    reveal();
    return () => observer.disconnect();
  }, [active, phrase, page, selected?.text, zoom, angle, content.data, wide]);
  useEffect(() => {
    if (!wide) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') expand(false);
    };
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('keydown', esc);
      document.body.style.overflow = previous;
    };
  }, [wide]);
  const icon = (name: string, Icon: typeof Search, fn: () => void, disabled = false) => (
    <Button
      variant="ghost"
      className="icon"
      title={name}
      aria-label={name}
      onClick={fn}
      disabled={disabled}
    >
      <Icon />
    </Button>
  );
  return (
    <section ref={wrapper} className={'viewer card ' + (wide ? 'expanded' : '')}>
      <div className="spread toolbar">
        <Select
          aria-label={t('File version', 'फ़ाइल संस्करण')}
          value={file.id}
          items={record.files
            .filter((x) => !x.sourceOnly)
            .map((x) => [x.id, label(x.size) + ' · ' + x.name + ' · v' + x.edition])}
          onChange={(e) => change({ file: e.target.value, page: 1, textSource: '' }, false)}
        />
        <div className="row">
          {icon(t('Previous', 'पिछला'), ChevronLeft, () => move(page - 1), page === 1)}
          <input
            key={page}
            aria-label={t('Page', 'पृष्ठ')}
            type="number"
            min={1}
            max={file.count ?? 1}
            defaultValue={page}
            onKeyDown={(e) => {
              if (e.key === 'Enter') move(+e.currentTarget.value);
            }}
            onBlur={(e) => {
              if (+e.target.value !== page) move(+e.target.value);
            }}
          />{' '}
          / {file.count ?? '—'}
          {icon(t('Next', 'अगला'), ChevronRight, () => move(page + 1), page >= (file.count ?? 1))}
        </div>
        <div className="row">
          {icon(t('Zoom out', 'छोटा करें'), ZoomOut, () => magnify(Math.max(0.5, zoom - 0.25)))}
          {Math.round(zoom * 100)}%
          {icon(t('Zoom in', 'बड़ा करें'), ZoomIn, () => magnify(Math.min(5, zoom + 0.25)))}
          {pdf && icon(t('Rotate', 'घुमाएँ'), RotateCw, () => turn((angle + 90) % 360))}
          {icon(
            wide ? t('Exit full screen', 'पूर्ण स्क्रीन बंद करें') : t('Full screen', 'पूर्ण स्क्रीन'),
            wide ? Minimize : Maximize,
            () => expand(!wide),
          )}
        </div>
      </div>
      <div className="reader">
        <div className="paper-scroll">
          <Load query={content}>
            {(doc) => (
              <div className="paper" style={{ width: zoom * 100 + '%' }}>
                {doc instanceof Blob ? (
                  <PageImage blob={doc} />
                ) : (
                  <Canvas pdf={doc} page={page} rotation={angle} zoom={zoom} />
                )}
                {hits.map((words, i) =>
                  words.map((word, j) => {
                    const b = rotate(word, angle);
                    return (
                      <span
                        key={i + '-' + j}
                        className={'box ' + (i === active ? 'selected' : '')}
                        style={{
                          left: b.x * 100 + '%',
                          top: b.y * 100 + '%',
                          width: b.w * 100 + '%',
                          height: b.h * 100 + '%',
                        }}
                      />
                    );
                  }),
                )}
              </div>
            )}
          </Load>
        </div>
        <div className="reading stack">
          <form
            className="row"
            key={phrase}
            onSubmit={(e) => {
              e.preventDefault();
              setActive(0);
              change(
                { q: String(new FormData(e.currentTarget).get('phrase')).trim(), textSource: '' },
                false,
              );
            }}
          >
            <input
              name="phrase"
              className="grow"
              aria-label={t('Find in file', 'फ़ाइल में खोजें')}
              defaultValue={phrase}
              placeholder={t('Find in file', 'फ़ाइल में खोजें')}
            />
            <Button type="submit" aria-label={t('Find', 'खोजें')}>
              <Search />
            </Button>
          </form>
          {phrase && (
            <div className="spread">
              <small aria-live="polite">
                {hits.length ? active + 1 : 0} / {hits.length} · {found.data?.length ?? 0}{' '}
                {t('matching pages', 'मिलते पृष्ठ')}
              </small>
              <div className="row">
                {icon(t('Previous hit', 'पिछला मिलान'), ArrowUp, () => next(-1))}
                {icon(t('Next hit', 'अगला मिलान'), ArrowDown, () => next(1))}
              </div>
            </div>
          )}
          {found.data && found.data.length > 0 && (
            <Select
              aria-label={t('Matching pages', 'मिलते पृष्ठ')}
              value={found.data.includes(page) ? page : ''}
              placeholder={t('Jump to match', 'मिलान पर जाएँ')}
              items={found.data.map((p) => [p, t('Page ', 'पृष्ठ ') + p])}
              onChange={(e) => {
                if (e.target.value) move(+e.target.value);
              }}
            />
          )}
          {leaf.isError ? (
            <ErrorBox error={leaf.error} retry={() => void leaf.refetch()} />
          ) : !data ? (
            <p>{t('Recognition pending', 'पाठ पहचान लंबित')}</p>
          ) : (
            <>
              <div className="tabs text-source-tabs">
                {sources.map((s) => (
                  <Button
                    variant={s.id === selected?.id ? 'primary' : 'outline'}
                    className={s.id === selected?.id ? 'active' : ''}
                    aria-pressed={s.id === selected?.id}
                    key={s.id}
                    onClick={() => {
                      change({ textSource: s.id }, false);
                      setActive(0);
                    }}
                  >
                    {s.label} {phrase && matches(s.text, phrase).length}
                  </Button>
                ))}
              </div>
              {data.recognitionFailed && (
                <p>
                  {t(
                    'Recognition failed. Previously saved text is shown.',
                    'पहचान विफल हुई। पहले सहेजा गया पाठ दिखाया गया है।',
                  )}
                </p>
              )}
              {selected?.id === 'ocr' && (
                <small>
                  {t('OCR confidence', 'OCR विश्वास')} · {Math.round(data.confidence)}%{' '}
                  {data.confidence < 70 && t(' · Check wording', ' · जाँचें')}
                </small>
              )}
              {hits.length > 0 && !hits[active]?.length && (
                <p>
                  {t(
                    'No page coordinates for this correction.',
                    'इस सुधार के लिए पृष्ठ निर्देशांक उपलब्ध नहीं हैं।',
                  )}
                </p>
              )}
              {selected ? (
                <Marked text={selected.text} phrase={phrase} current={active} />
              ) : (
                <p>{t('No text recognized.', 'पाठ नहीं मिला।')}</p>
              )}
              <div className="row">
                <small>{data.review}</small>
                {canEdit && (
                  <Button onClick={() => setEdit('edit')}>
                    <PencilLine />
                    {t('Edit OCR text', 'OCR पाठ सुधारें')}
                  </Button>
                )}
                <Button variant="outline" onClick={() => setEdit('history')}>
                  <History />
                  {t('Text history', 'पाठ इतिहास')}
                </Button>
                {editable &&
                  file.current &&
                  ['Completed', 'Failed'].includes(file.state) &&
                  data.review !== 'Approved' &&
                  can('documents.retry') && (
                    <Action
                      variant="ghost"
                      ask={t(
                        'Run OCR again on this page? Saved corrections will be kept.',
                        'इस पृष्ठ पर OCR फिर चलाएँ? सुधार सुरक्षित रहेंगे।',
                      )}
                      run={() =>
                        save(base + '/retry', {
                          version: file.version,
                          recordVersion: record.version,
                          page,
                        })
                      }
                    >
                      <RefreshCw />
                      {t('Redo page OCR', 'पृष्ठ OCR फिर करें')}
                    </Action>
                  )}
                {file.current &&
                  can('documents.review') &&
                  ['Indexed', 'Captured', 'Pending Verification'].includes(record.status) &&
                  ['Approved', 'Rejected'].map((review) => (
                    <Action
                      key={review}
                      variant="outline"
                      ask={t('Review page?', 'पृष्ठ जाँचें?')}
                      run={() =>
                        save(
                          base + '/pages/' + page,
                          { version: data.version, recordVersion: record.version, review },
                          'PUT',
                        )
                      }
                    >
                      {review}
                    </Action>
                  ))}
              </div>
              {edit && (
                <TextEditor
                  key={page}
                  initial={data}
                  recordVersion={record.version}
                  base={base}
                  allow={canEdit}
                  history={edit === 'history' || !canEdit}
                  show={(value) => setEdit(value ? 'history' : 'edit')}
                  close={() => dismiss('ocrTab')}
                  saved={() => {
                    setActive(0);
                    dismiss('ocrTab');
                  }}
                >
                  {content.data instanceof Blob ? (
                    <PageImage blob={content.data} />
                  ) : content.data ? (
                    <Canvas pdf={content.data} page={page} zoom={1} rotation={angle} />
                  ) : null}
                </TextEditor>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
type Revision = { id: number; at: string; origin: string; actor: string; text: string };
function TextEditor({
  initial,
  recordVersion,
  base,
  allow,
  history,
  show,
  close,
  saved,
  children,
}: {
  initial: Leaf;
  recordVersion: number;
  base: string;
  allow: boolean;
  history: boolean;
  show: (value: boolean) => void;
  close: () => void;
  saved: () => void;
  children: React.ReactNode;
}) {
  const [snapshot] = useState(() => ({ leaf: initial, recordVersion }));
  const { leaf } = snapshot;
  const original =
    leaf.correction ??
    (leaf.machine
      ? withPageLines(leaf.machine, words(leaf.boxes))
      : withPageLines(leaf.native, words(leaf.nativeBoxes)));
  const [text, update] = useState(original);
  const path = base + '/pages/' + leaf.page;
  const revisions = useRead<Revision[]>(path + '/history');
  return (
    <Modal
      wide
      dirty={text !== original}
      title={t('Page ', 'पृष्ठ ') + leaf.page + ' · ' + t('OCR text', 'OCR पाठ')}
      close={close}
    >
      <div className="tabs">
        {allow && (
          <button
            className={!history ? 'active' : ''}
            aria-pressed={!history}
            onClick={() => show(false)}
          >
            {t('Edit OCR text', 'OCR सुधारें')}
          </button>
        )}
        <button
          className={history ? 'active' : ''}
          aria-pressed={history}
          onClick={() => show(true)}
        >
          {t('Text history', 'पाठ इतिहास')}
        </button>
      </div>
      {history ? (
        <Load query={revisions}>
          {(items) => (
            <div className="stack">
              {items.length === 0 && <p>{t('No text changes yet.', 'अब तक बदलाव नहीं।')}</p>}
              {items.map((x) => (
                <article key={x.id} className="card stack">
                  <div className="spread">
                    <strong>
                      {x.origin} · {x.actor}
                    </strong>
                    <small>{fmt(x.at)}</small>
                  </div>
                  <p className="revision-text">{x.text}</p>
                  {allow && (
                    <Button
                      variant="outline"
                      disabled={text === x.text}
                      onClick={() => {
                        update(x.text);
                        show(false);
                      }}
                    >
                      {t('Use this text in editor', 'संपादक में यह पाठ लें')}
                    </Button>
                  )}
                </article>
              ))}
            </div>
          )}
        </Load>
      ) : (
        <Form
          action={t('Save correction', 'सुधार सहेजें')}
          disabled={!allow || text === original || !text.trim()}
          submit={async () => {
            await save(
              path,
              { version: leaf.version, recordVersion: snapshot.recordVersion, text },
              'PUT',
            );
            saved();
          }}
        >
          <p>
            {t(
              'Compare the scan with the text. Saving updates search and keeps the original file and earlier text.',
              'पाठ को स्कैन से मिलाएँ। पुरानी फ़ाइल व पाठ सुरक्षित रहेंगे।',
            )}
          </p>
          <div className="grid2">
            <div className="proof">{children}</div>
            <textarea
              autoFocus
              required
              maxLength={200000}
              rows={17}
              aria-label={t('Corrected OCR text', 'सुधारा हुआ पाठ')}
              value={text}
              onChange={(e) => update(e.target.value)}
            />
          </div>
          <div className="spread">
            <small>
              {text.length.toLocaleString()} {t('characters', 'अक्षर')}
            </small>
            <Button variant="ghost" onClick={() => update(original)}>
              {t('Undo edits', 'बदलाव पूर्ववत')}
            </Button>
          </div>
        </Form>
      )}
    </Modal>
  );
}
