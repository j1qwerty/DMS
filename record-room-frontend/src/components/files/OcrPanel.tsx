import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, PencilSimple } from '@phosphor-icons/react';
import { Document, Page } from 'react-pdf';
import { usePageKeys } from '../../hooks/usePageKeys';
import { useFlash, useService, useSession } from '../../hooks/useService';
import { useReaderWidth } from '../../hooks/useReaderWidth';
import { PageStepper } from './PageStepper';
import type { FileScan } from '../../types';
import { Button, LinkButton } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { StatusBadge } from '../ui/Flash';

const PDF_OPTIONS = {
  cMapUrl: '/cmaps/',
  standardFontDataUrl: '/standard_fonts/',
  wasmUrl: '/wasm/',
};

export function OcrPanel({
  fileId,
  pages,
  reload,
}: {
  fileId: string;
  pages: FileScan[];
  reload: () => void;
}) {
  const { allowed } = useSession();
  const scans = useMemo(
    () => pages.filter((page) => page.hasDocument || page.ocrText?.trim()),
    [pages],
  );
  const [selectedId, setSelectedId] = useState<string>();
  const [editingId, setEditingId] = useState<string>();
  const index = Math.max(
    0,
    scans.findIndex((scan) => scan.id === selectedId),
  );
  const page = scans[index];
  const editing = page?.id === editingId;
  const select = (position: number) => {
    const next = scans[position - 1];
    if (next && !editing) setSelectedId(next.id);
  };
  usePageKeys((delta) => select(index + 1 + delta), scans.length > 1 && !editing);

  if (!page)
    return (
      <EmptyState
        title="No pages to read"
        description="Pages with a scan or saved text appear here."
      />
    );

  return (
    <section
      aria-label="Studio workspace OCR"
      className="overflow-hidden rounded-xl border border-base bg-[var(--rr-surface)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base bg-[var(--rr-bg)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <PageStepper page={index + 1} total={scans.length} disabled={editing} onChange={select} />
          <p className="muted text-xs">Studio workspace</p>
        </div>
        {allowed('studio.use') && (
          <LinkButton
            size="sm"
            variant="ghost"
            to={`/files/${fileId}/studio?page=${encodeURIComponent(page.id)}`}
            icon={<PencilSimple size={15} />}
          >
            Open page in Studio
          </LinkButton>
        )}
      </div>
      <WorkspacePage
        key={page.id}
        page={page}
        scans={scans}
        reload={reload}
        onEditing={(active) => setEditingId(active ? page.id : undefined)}
      />
    </section>
  );
}

function WorkspacePage({
  page,
  scans,
  reload,
  onEditing,
}: {
  page: FileScan;
  scans: FileScan[];
  reload: () => void;
  onEditing: (editing: boolean) => void;
}) {
  const service = useService();
  const { allowed } = useSession();
  const { success, danger } = useFlash();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{ url: string; pdf: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [running, setRunning] = useState(false);
  const [confirmed, setConfirmed] = useState<{ before?: string; after: string }>();
  const canvasRef = useRef<HTMLDivElement>(null);
  const width = useReaderWidth(canvasRef);
  const canEdit = allowed('digitization.upload');
  const isProcessing = page.status === 'Processing';
  const text =
    confirmed && page.ocrText === confirmed.before ? confirmed.after : (page.ocrText ?? '');

  useEffect(() => {
    if (!page.hasDocument) return;
    let live = true;
    let url: string | null = null;
    void service.digitization
      .scanBlob(page.id, page.hasProcessed ? 'processed' : 'original')
      .then((blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setPreview({ url, pdf: blob.type === 'application/pdf' });
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [page.id, page.hasDocument, page.hasProcessed, page.enhancement, page.sha256, service]);

  const edit = (text: string | null) => {
    setDraft(text);
    onEditing(text !== null);
  };

  const save = async () => {
    if (draft === null) return;
    setSaving(true);
    try {
      const result = await service.digitization.saveOcrText(page.id, draft);
      if (result.ok) {
        setConfirmed({ before: page.ocrText, after: result.value.ocrText ?? draft });
        edit(null);
        reload();
        success(`OCR text saved for page ${page.pageNo}.`);
      } else danger(result.error);
    } catch {
      danger('Could not save the OCR correction.');
    } finally {
      setSaving(false);
    }
  };

  const rerun = async () => {
    setRunning(true);
    onEditing(true);
    try {
      const result = await service.digitization.runOcr(page.id);
      if (!result.ok) {
        danger(result.error);
        return;
      }
      if (result.value.ocrText.trim()) {
        setConfirmed({ before: page.ocrText, after: result.value.ocrText });
        success('OCR text updated.');
      } else {
        success('OCR found no new text.');
      }
      reload();
    } catch {
      danger('Could not run OCR for this page.');
    } finally {
      setRunning(false);
      onEditing(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      success('Text copied.');
    } catch {
      danger('Clipboard access blocked.');
    }
  };

  return (
    <div className="grid min-w-0 lg:grid-cols-[minmax(0,1fr)_minmax(290px,36%)]">
      <div className="min-w-0">
        <div
          className="truncate border-b border-base px-4 py-3 text-sm font-semibold"
          title={page.filename}
        >
          {page.filename}
        </div>
        <div
          ref={canvasRef}
          className="min-h-72 overflow-auto bg-[var(--rr-surface-2)] p-4 lg:h-[calc(100dvh-20rem)]"
        >
          {preview?.pdf ? (
            <Suspense fallback={<p className="muted text-sm">Loading preview…</p>}>
              <Document file={preview.url} options={PDF_OPTIONS}>
                <Page
                  pageNumber={page.pageIndex ?? 1}
                  width={width || undefined}
                  className="mx-auto shadow-sm"
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                />
              </Document>
            </Suspense>
          ) : preview ? (
            <img
              src={preview.url}
              alt={page.filename}
              onError={() => {
                setPreview(null);
                setFailed(true);
              }}
              className="mx-auto block max-w-full rounded-sm shadow-sm"
            />
          ) : (
            <p className="muted py-8 text-center text-sm">
              {failed || !page.hasDocument ? 'Preview unavailable.' : 'Loading preview…'}
            </p>
          )}
        </div>
      </div>
      <aside
        aria-label="Page text"
        className="min-w-0 overflow-hidden border-t border-base lg:border-l lg:border-t-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base px-4 py-2.5">
          <div>
            <p className="text-sm font-semibold">OCR text</p>
            <p className="muted mt-0.5 text-xs">
              Page {page.pageNo} · v{page.version}
            </p>
          </div>
          <StatusBadge status={page.status} />
        </div>
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap gap-2">
            {!!text.trim() && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Copy size={14} />}
                onClick={() => void copy(text)}
              >
                Copy
              </Button>
            )}
            {(!!text.trim() || scans.some((scan) => scan.ocrText?.trim())) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void copy(
                    scans
                      .map(
                        (scan) =>
                          `Page ${scan.pageNo} · v${scan.version}\n${scan.id === page.id ? text : (scan.ocrText ?? '')}`,
                      )
                      .join('\n\n'),
                  )
                }
              >
                Copy all
              </Button>
            )}
            {canEdit && draft === null && (
              <Button size="sm" variant="secondary" disabled={running} onClick={() => edit(text)}>
                Edit text
              </Button>
            )}
            {allowed('studio.use') && page.hasDocument && draft === null && (
              <Button
                size="sm"
                variant="ghost"
                disabled={running || isProcessing}
                onClick={() => void rerun()}
              >
                {running ? 'Running…' : 'Re-run OCR'}
              </Button>
            )}
          </div>
          {draft !== null ? (
            <>
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={14}
                aria-label="OCR correction"
                className="focus-ring min-h-48 w-full rounded-lg border border-base bg-[var(--rr-bg)] p-3 text-sm leading-6"
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" disabled={saving} onClick={() => edit(null)}>
                  Cancel
                </Button>
                <Button size="sm" disabled={saving} onClick={() => void save()}>
                  {saving ? 'Saving…' : 'Save correction'}
                </Button>
              </div>
            </>
          ) : (
            <p className="max-h-[56vh] overflow-auto whitespace-pre-wrap break-words text-sm leading-6">
              {text.trim() ||
                (isProcessing ? 'OCR is processing.' : 'No saved text for this page.')}
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
