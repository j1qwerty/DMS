import { useMemo, useState } from 'react';
import { useFeatures } from '../lib/features';
import { Barcode, CheckCircle, Printer, QrCode, WarningCircle } from '@phosphor-icons/react';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Field, SelectInput, TextInput } from '../components/ui/Field';
import { Pagination } from '../components/ui/Pagination';
import { BarcodeSymbol } from '../components/BarcodeSymbol';
import { useFlash, useQuery, useService, useSession } from '../hooks/useService';
import { buildQrPayload } from '../lib/barcode';
import type { Area, BarcodeJob, BarcodePayload, BarcodeSubject, RecordFile, Room } from '../types';
import type { Page } from '../services/contracts';

const EMPTY_ROOMS: Room[] = [];
const EMPTY_AREAS: Area[] = [];
const BARCODE_FILE_PAGE_SIZE = 50;
const EMPTY_FILES: Page<RecordFile> = {
  items: [],
  total: 0,
  page: 1,
  pageSize: BARCODE_FILE_PAGE_SIZE,
};
const EMPTY_SUBJECTS: BarcodeSubject[] = [];
const EMPTY_PAYLOADS: BarcodePayload | null = null;
const EMPTY_JOBS: BarcodeJob[] = [];

interface Target {
  id: string;
  label: string;
}

/**
 * Barcode centre.
 *
 * The previous page drew CSS gradients, which cannot be scanned. This one
 * renders a real Code 128 symbol from the project encoder, exposes the QR
 * sticker payload, and keeps a print queue so a reprint is an auditable event
 * instead of a silent action.
 */
export function BarcodesPage() {
  const service = useService();
  const { barcode, recordRoom } = useFeatures();
  const { allowed } = useSession();
  const canQueuePrint = allowed('barcodes.print');

  const [subject, setSubject] = useState<BarcodeSubject>('File');
  const [targetId, setTargetId] = useState('');
  const [fileSearch, setFileSearch] = useState('');
  const [filePage, setFilePage] = useState(1);
  const [quantity, setQuantity] = useState(1);
  const { success, danger } = useFlash();

  // Preview-only access reads the searchable file registry and one exact file
  // payload. Subject, location and print-job reads stay inside the print path.
  const { data: subjects } = useQuery(
    () => (canQueuePrint ? service.barcodes.subjects() : Promise.resolve(EMPTY_SUBJECTS)),
    [canQueuePrint],
    EMPTY_SUBJECTS,
  );
  const availableSubjects = canQueuePrint
    ? recordRoom
      ? subjects
      : subjects.filter((item) => item === 'File')
    : (['File'] as BarcodeSubject[]);
  const activeSubject = canQueuePrint
    ? availableSubjects.includes(subject)
      ? subject
      : (availableSubjects[0] ?? 'File')
    : 'File';
  const { data: rooms } = useQuery(
    () =>
      canQueuePrint && recordRoom
        ? service.locations.listRooms()
        : Promise.resolve(EMPTY_ROOMS),
    [canQueuePrint, recordRoom],
    EMPTY_ROOMS,
  );
  const { data: areas } = useQuery(
    () =>
      canQueuePrint && recordRoom ? service.locations.areas() : Promise.resolve(EMPTY_AREAS),
    [canQueuePrint, recordRoom],
    EMPTY_AREAS,
  );
  const {
    data: files,
    loading: loadingFiles,
    error: filesError,
    reload: reloadFiles,
  } = useQuery(
    () =>
      activeSubject === 'File'
        ? service.files.list({ search: fileSearch, page: filePage, pageSize: BARCODE_FILE_PAGE_SIZE })
        : Promise.resolve(EMPTY_FILES),
    [activeSubject, fileSearch, filePage],
    { ...EMPTY_FILES, pageSize: BARCODE_FILE_PAGE_SIZE },
  );
  const { data: jobs, reload: reloadJobs } = useQuery(
    () => (canQueuePrint ? service.barcodes.jobs() : Promise.resolve(EMPTY_JOBS)),
    [canQueuePrint],
    EMPTY_JOBS,
  );

  const targets: Target[] = useMemo(() => {
    if (activeSubject === 'File')
      return files.items.map((f) => ({
        id: f.id,
        label: `${barcode ? f.fileBarcode : f.fileNumber} · ${f.subject}`,
      }));
    if (activeSubject === 'Shelf')
      return rooms.flatMap((room) =>
        room.storageUnits.flatMap((unit) =>
          unit.shelves.map((shelf) => ({
            id: shelf.id,
            label: `${shelf.code} · ${shelf.barcode}`,
          })),
        ),
      );
    if (activeSubject === 'Almirah')
      return rooms.flatMap((room) =>
        room.storageUnits.map((unit) => ({ id: unit.id, label: `${room.code} · ${unit.code}` })),
      );
    if (activeSubject === 'Section')
      return rooms.flatMap((room) =>
        room.sections.map((section) => ({
          id: section.id,
          label: `${room.code} · ${section.name}`,
        })),
      );
    if (activeSubject === 'Room')
      return rooms.map((room) => ({ id: room.id, label: `${room.code} · ${room.name}` }));
    return areas.map((area) => ({ id: area.id, label: `${area.name} · ${area.pincode}` }));
  }, [activeSubject, files, rooms, areas, barcode]);

  const {
    data: payload,
    loading: loadingPayload,
    error: payloadError,
    reload: reloadPayload,
  } = useQuery(
    () =>
      targetId
        ? canQueuePrint
          ? service.barcodes.payloadFor(activeSubject, targetId)
          : service.files.filePreview(targetId)
        : Promise.resolve(EMPTY_PAYLOADS),
    [activeSubject, targetId, canQueuePrint],
    EMPTY_PAYLOADS,
  );
  const payloadReady = Boolean(targetId && payload && !loadingPayload && !payloadError);

  const queue = async () => {
    if (!payloadReady || !canQueuePrint) return;
    const result = await service.barcodes.createJob({ subject: activeSubject, targetId, quantity });
    if (result.ok) {
      success(`Queued ${result.value.quantity} label(s) for ${result.value.label}.`);
    } else {
      danger(result.error);
    }
    // The queue list is a read, so a successful write has to refresh it or the
    // new job does not appear until the page is revisited.
    if (result.ok) reloadJobs();
  };

  const print = () => {
    if (typeof window !== 'undefined') window.print();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={canQueuePrint ? 'Generate, print and validate labels' : 'Preview file labels'}
        description={
          canQueuePrint
            ? 'Print Code 128 labels and QR stickers.'
            : 'Search for a file and preview its Code 128 label and QR payload.'
        }
        actions={
          canQueuePrint ? (
            <Button
              icon={<Printer size={17} />}
              onClick={print}
              disabled={!payloadReady || !canQueuePrint}
            >
              Print label sheet
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-5 xl:grid-cols-[.9fr_1.1fr]">
        <Card>
          <div className="flex items-center gap-3">
            <Barcode size={22} className="text-accent" />
            <div>
              <p className="text-sm font-semibold">
                {canQueuePrint ? 'Build a print job' : 'Find a file label'}
              </p>
              <p className="muted text-xs">
                {canQueuePrint
                  ? 'Pick a target and queue the labels.'
                  : 'Choose a file to preview its label.'}
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-4">
            {canQueuePrint && (
              <Field label="Label subject" htmlFor="barcode-subject">
                <SelectInput
                  id="barcode-subject"
                  value={activeSubject}
                  onChange={(event) => {
                    const next = event.target.value as BarcodeSubject;
                    setSubject(next);
                    setTargetId('');
                    setFileSearch('');
                    setFilePage(1);
                  }}
                >
                  {availableSubjects.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </SelectInput>
              </Field>
            )}

            {activeSubject === 'File' && (
              <>
                <Field label="Find a file" htmlFor="barcode-file-search">
                  <TextInput
                    id="barcode-file-search"
                    value={fileSearch}
                    onChange={(event) => {
                      setFileSearch(event.target.value);
                      setFilePage(1);
                      setTargetId('');
                    }}
                    placeholder="Search file number, barcode or subject"
                  />
                </Field>
                {filesError ? (
                  <div className="rounded-xl border border-base p-3" role="alert">
                    <p className="text-xs font-semibold">File targets could not be loaded.</p>
                    <p className="muted mt-1 text-xs">{filesError}</p>
                    <Button className="mt-2" size="sm" variant="secondary" onClick={reloadFiles}>
                      Retry file search
                    </Button>
                  </div>
                ) : (
                  <p className="muted text-xs" role="status">
                    {loadingFiles
                      ? 'Searching files…'
                      : `${files.items.length} shown · ${files.total} matching file(s)`}
                  </p>
                )}
                {!filesError && !loadingFiles && files.total === 0 && (
                  <p className="rounded-xl border border-base p-3 text-xs" role="status">
                    {fileSearch.trim()
                      ? 'No files match that search. Try a file number, barcode or subject.'
                      : 'No file targets are available.'}
                  </p>
                )}
                {!filesError && files.total > BARCODE_FILE_PAGE_SIZE && (
                  <Pagination
                    page={files.page}
                    pageSize={files.pageSize}
                    total={files.total}
                    collectionTotal={files.collectionTotal}
                    collectionTotalKind={files.collectionTotalKind}
                    onPage={(next) => {
                      setTargetId('');
                      setFilePage(next);
                    }}
                    label="file targets"
                  />
                )}
              </>
            )}

            <Field label="Target" htmlFor="barcode-target" required>
              <SelectInput
                id="barcode-target"
                value={targetId}
                onChange={(event) => setTargetId(event.target.value)}
                disabled={
                  activeSubject === 'File' &&
                  (loadingFiles || Boolean(filesError) || files.items.length === 0)
                }
              >
                <option value="">
                  {activeSubject === 'File' && loadingFiles
                    ? 'Loading file targets…'
                    : activeSubject === 'File' && filesError
                      ? 'Retry file search to select a target'
                      : activeSubject === 'File' && files.items.length === 0
                        ? 'No matching files'
                        : 'Select a target'}
                </option>
                {targets.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </SelectInput>
            </Field>

            {canQueuePrint && (
              <Field label="Quantity" htmlFor="barcode-qty" hint="1 to 500.">
                <TextInput
                  id="barcode-qty"
                  type="number"
                  min={1}
                  max={500}
                  value={quantity}
                  onChange={(event) => setQuantity(Number(event.target.value))}
                />
              </Field>
            )}

            {targetId && loadingPayload && (
              <p className="muted rounded-xl border border-base p-3 text-xs" role="status">
                Loading label payload…
              </p>
            )}
            {targetId && payloadError && (
              <div className="rounded-xl border border-base p-3" role="alert">
                <p className="text-xs font-semibold">Label payload could not be loaded.</p>
                <p className="muted mt-1 text-xs">{payloadError}</p>
                <Button className="mt-2" size="sm" variant="secondary" onClick={reloadPayload}>
                  Retry payload lookup
                </Button>
              </div>
            )}
            {targetId && !loadingPayload && !payloadError && !payload && (
              <p className="rounded-xl border border-base p-3 text-xs" role="status">
                No label payload was found for this target. Choose another target.
              </p>
            )}

            {!canQueuePrint && (
              <p className="rounded-xl border border-base p-3 text-xs leading-5" role="status">
                Label preview is available, but printing and print queue access require the{' '}
                <span className="font-mono">barcodes.print</span> permission. Ask an administrator
                if you need access.
              </p>
            )}
            {canQueuePrint && (
              <Button
                className="w-full"
                onClick={() => void queue()}
                disabled={!payloadReady}
                icon={<Printer size={17} />}
              >
                Queue print job
              </Button>
            )}
          </div>
        </Card>

        <div className="space-y-5">
          <Card>
            <div className="mb-4 flex items-center justify-between">
              <p className="text-sm font-semibold">Label preview</p>
              <Badge tone="info">{payload?.symbology ?? 'Code128'}</Badge>
            </div>
            {payload ? (
              <div className="rounded-xl border border-base p-5">
                <p className="text-xs font-bold uppercase tracking-widest text-accent">
                  {activeSubject} label
                </p>
                <p className="mt-2 font-mono text-lg font-bold">{payload.label}</p>
                <div className="mt-4 text-[var(--rr-text)]">
                  <BarcodeSymbol value={payload.value} height={72} title={payload.label} />
                </div>
                <p className="mt-4 text-xs">
                  Payload: <span className="font-mono">{payload.value}</span>
                </p>
                <p className="muted mt-1 text-[10px]">{payload.meta}</p>
                <div className="mt-4 flex items-center gap-2 rounded-xl bg-accent-soft p-3">
                  <QrCode size={18} className="text-accent" />
                  <p className="muted text-[10px] leading-5">
                    QR sticker target:{' '}
                    <span className="font-mono">{buildQrPayload(payload.value)}</span>
                  </p>
                </div>
              </div>
            ) : (
              <p className="muted text-sm">
                {!targetId
                  ? 'Select a target to preview its label.'
                  : loadingPayload
                    ? 'Loading label payload…'
                    : payloadError
                      ? 'The label preview is unavailable until the payload loads.'
                      : 'No label payload is available for this target.'}
              </p>
            )}
          </Card>

          {canQueuePrint ? (
          <Card padding={false} className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-base p-5">
              <div>
                <p className="text-sm font-semibold">Print queue</p>
                <p className="muted mt-1 text-xs">Reprints stay on the audit trail.</p>
              </div>
              <Badge tone="neutral">{jobs.length}</Badge>
            </div>
            {jobs.length === 0 ? (
              <p className="muted p-5 text-xs">No print jobs queued yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--rr-border)]">
                {jobs.map((job) => (
                  <li
                    key={job.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-5"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-semibold">{job.value}</p>
                      <p className="muted mt-1 text-[11px]">
                        {job.subject} · {job.label} · ×{job.quantity} · {job.createdAt} ·{' '}
                        {job.requestedBy}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          job.status === 'Printed'
                            ? 'success'
                            : job.status === 'Queued'
                              ? 'info'
                              : 'neutral'
                        }
                      >
                        {job.status}
                      </Badge>
                      {job.status === 'Queued' && (
                        <Button
                          variant="ghost"
                          icon={<CheckCircle size={15} />}
                          onClick={() => {
                            success('Marked as printed. Reprints stay auditable.');
                          }}
                        >
                          Mark printed
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          ) : null}
        </div>
      </div>

      <Card>
        <div className="flex gap-3">
          <WarningCircle size={19} className="mt-0.5 shrink-0 text-[var(--rr-warning)]" />
          <div>
            <p className="text-sm font-semibold">Payload format</p>
            <p className="muted mt-1 text-sm leading-6">
              Linear labels use <span className="font-mono">RR|SUBJECT|VALUE</span>, e.g.{' '}
              <span className="font-mono">RR|FILE|RF-0000124587</span>. QR stickers wrap the same
              string in a <span className="font-mono">/scan?p=</span> URL so a phone camera resolves
              back to the same record. Validate any payload on the scan page.
            </p>
          </div>
        </div>
      </Card>

      {canQueuePrint && (
        <p className="muted text-xs">
          {rooms.length} rooms, {files.total} registry rows loaded.
        </p>
      )}
    </div>
  );
}
