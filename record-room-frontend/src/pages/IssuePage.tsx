import { useFeatures } from '../lib/features';
import { useRef, useState } from 'react';
import {
  Barcode,
  CheckCircle,
  ClipboardText,
  MagnifyingGlass,
  Plus,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Field, FormGrid, SelectInput, TextInput } from '../components/ui/Field';
import { EmployeeCombobox } from '../components/EmployeeCombobox';
import { Flash } from '../components/ui/Flash';
import { EmptyState } from '../components/ui/EmptyState';
import { Pagination } from '../components/ui/Pagination';
import { useQuery, useService, useSession } from '../hooks/useService';
import { useScanAutoSubmit } from '../hooks/useScanAutoSubmit';
import type { Employee, RecordFile } from '../types';
import type { BorrowerRow, Page } from '../services/contracts';

const EMPTY_EMPLOYEES: Page<Employee> = { items: [], total: 0, page: 1, pageSize: 100 };
const EMPTY_FILES: Page<RecordFile> = { items: [], total: 0, page: 1, pageSize: 8 };
const EMPTY_BORROWERS: Page<BorrowerRow> = { items: [], total: 0, page: 1, pageSize: 25 };

/**
 * Scanner-first multi-file issue desk.
 *
 * Reproduces `Record.php: multipleFileIssue/savemultipleissuefile`: scan several
 * files against one requisition, set a due date, and commit a single receipt.
 * Every guard runs in the service so the page only reports the verdict.
 */
export function IssuePage() {
  const { barcode } = useFeatures();
  /** What people read and say: the barcode when it is in use, otherwise the file number. */
  const ref = (file: { fileBarcode: string; fileNumber: string }) =>
    barcode ? file.fileBarcode : file.fileNumber;
  const service = useService();
  const { allowed } = useSession();

  const [scan, setScan] = useState('');
  const [fileSearch, setFileSearch] = useState('');
  // The borrower field: the typed query plus the pick made from it. A query
  // that matches nobody is kept — the issue records the name as typed.
  const [employeeQuery, setEmployeeQuery] = useState('');
  const [cart, setCart] = useState<RecordFile[]>([]);
  const [borrowerType, setBorrowerType] = useState<'Employee' | 'Depositor'>('Employee');
  const [employeeCode, setEmployeeCode] = useState('');
  const [depositorCode, setDepositorCode] = useState('');
  const [purpose, setPurpose] = useState('');
  const [dueAt, setDueAt] = useState(defaultDueDate());
  const [remark, setRemark] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [borrowerPage, setBorrowerPage] = useState(1);
  const requestAttempt = useRef<{ signature: string; id: string } | null>(null);
  const scanInputRef = useRef<HTMLInputElement>(null);
  const scanQueue = useRef<Promise<void>>(Promise.resolve());

  // The borrower roll-up lives in the API; the employee matches are fetched by
  // the combobox itself. The picked employee is looked up by code so the
  // receipt carries the department exactly as filed.
  const { data: employeePage } = useQuery(
    () => service.employees.list({ pageSize: 500, status: 'Active' }),
    [],
    EMPTY_EMPLOYEES,
  );
  const employees = employeePage.items;
  const employee = employees.find((item) => item.employeeCode === employeeCode) ?? null;
  const { data: fileSearchPage } = useQuery(
    () =>
      fileSearch.trim().length >= 2
        ? service.files.list({ search: fileSearch.trim(), status: 'Available', pageSize: 8 })
        : Promise.resolve(EMPTY_FILES),
    [fileSearch],
    EMPTY_FILES,
  );

  const { data: nextReceipt, reload: reloadReceipt } = useQuery(
    () => service.issues.nextReceiptNumber(),
    [],
    '…',
  );
  const { data: borrowers, reload: reloadBorrowers } = useQuery(
    () => service.issues.borrowers({ page: borrowerPage, pageSize: 25 }),
    [borrowerPage],
    EMPTY_BORROWERS,
    // Issue and return on another desk change who still has files out.
    ['issues'],
  );

  // A barcode is an exact identity. Never turn a failed scan into a fuzzy first
  // search result, and queue bursts so a slower lookup cannot drop the next code.
  const addScan = (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    scanQueue.current = scanQueue.current.then(async () => {
      setScanning(true);
      try {
        const file = barcode ? await service.files.byBarcode(value) : null;
        if (!file) {
          setError(
            `No exact barcode match for "${value}". Search the registry and choose a file to add.`,
          );
          return;
        }
        if (file.status !== 'Available') {
          setError(`${ref(file)} is ${file.status.toLowerCase()} and cannot be issued.`);
          return;
        }
        setError(null);
        setCart((current) =>
          current.some((item) => item.id === file.id) ? current : [...current, file],
        );
      } catch (error) {
        setError(error instanceof Error ? error.message : 'The scan could not be resolved.');
      } finally {
        if (scanInputRef.current?.value.trim() === value) setScan('');
        setScanning(false);
      }
    });
  };

  // D2: a barcode gun may not send Enter; a fast keystroke burst in the scan
  // input commits itself and keeps the input focused. Enter still submits.
  const onScanKeyDown = useScanAutoSubmit(
    scan,
    (candidate) => void addScan(candidate),
    scanInputRef,
  );

  const commit = async () => {
    setCommitting(true);
    try {
      const payload = {
        borrowerType,
        borrowerEmployeeCode: borrowerType === 'Employee' ? employeeCode : depositorCode,
        // A picked employee files under their own name; a typed-but-unmatched
        // name is recorded as typed (the notice on screen says so).
        borrowerName:
          borrowerType === 'Employee'
            ? (employee?.name ?? employeeQuery.trim())
            : 'Court advocate (walk-in)',
        department: borrowerType === 'Employee' ? (employee?.department ?? '') : 'Legal',
        purpose,
        fileIds: cart.map((file) => file.id),
        dueAt,
        remark,
      };
      const signature = JSON.stringify(payload);
      if (!requestAttempt.current || requestAttempt.current.signature !== signature) {
        requestAttempt.current = { signature, id: window.crypto.randomUUID() };
      }
      const result = await service.issues.issueFiles({
        ...payload,
        requestId: requestAttempt.current.id,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setReceipt(result.value.receiptNumber);
      requestAttempt.current = null;
      setError(null);
      setCart([]);
      setPurpose('');
      setRemark('');
      // The written receipt moves the borrower list and the receipt series on.
      reloadReceipt();
      reloadBorrowers();
    } finally {
      setCommitting(false);
    }
  };

  const reset = () => {
    setReceipt(null);
    setCart([]);
    setError(null);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Issue desk"
        description="Scan one file or a whole requisition — several files can go out on one receipt."
        actions={
          <Link to="/return" className="focus-ring text-xs font-semibold text-accent">
            Go to return desk
          </Link>
        }
      />

      {!allowed('issue.issue') && (
        <Flash
          tone="info"
          text="Your role can view receipts but not create new ones. The desk stays visible so you can follow what is out."
        />
      )}

      {receipt && (
        <Card>
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex gap-3">
              <CheckCircle size={22} weight="fill" className="mt-0.5 text-[var(--rr-success)]" />
              <div>
                <p className="text-sm font-semibold">Receipt {receipt} committed</p>
                <p className="muted mt-1 text-sm leading-6">
                  File statuses flipped to Issued, holders were set, and one movement event per file
                  was written alongside the audit entry.
                </p>
              </div>
            </div>
            <Button variant="ghost" onClick={reset}>
              Start another receipt
            </Button>
          </div>
        </Card>
      )}

      <div className="grid gap-5 xl:grid-cols-[.85fr_1.15fr]">
        <div className="space-y-5">
          <Card>
            <div className="flex items-center gap-2">
              {barcode ? (
                <Barcode size={19} className="text-accent" />
              ) : (
                <MagnifyingGlass size={19} className="text-accent" />
              )}
              <p className="text-sm font-semibold">{barcode ? '1. Scan files' : '1. Add files'}</p>
            </div>
            {barcode && (
              <>
                <form
                  className="mt-5 relative"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void addScan(scan);
                  }}
                >
                  <MagnifyingGlass
                    className="muted absolute left-4 top-1/2 -translate-y-1/2"
                    size={18}
                  />
                  <input
                    ref={scanInputRef}
                    value={scan}
                    onChange={(event) => setScan(event.target.value)}
                    onKeyDown={onScanKeyDown}
                    autoFocus
                    className="focus-ring h-12 w-full rounded-xl border border-base bg-[var(--rr-bg)] pl-11 pr-4 font-mono text-sm outline-none"
                    placeholder="Scan RF-0000124587 and press Enter"
                    aria-label="Scan file barcode"
                  />
                </form>
                <p className="muted mt-2 text-xs">
                  A USB scanner types like a keyboard and Enter submits. You can also search by
                  barcode, file number, subject or location and add a matching available record.
                </p>
              </>
            )}
            <div className={barcode ? 'mt-4' : 'mt-5'}>
              <TextInput
                value={fileSearch}
                autoFocus={!barcode}
                onChange={(event) => setFileSearch(event.target.value)}
                placeholder={
                  barcode
                    ? 'Search available files by subject, number or barcode'
                    : 'Search available files by file number or subject'
                }
                aria-label="Search available files to issue"
              />
              {fileSearch.trim().length >= 2 && (
                <div className="mt-2 overflow-hidden rounded-xl border border-base">
                  {fileSearchPage.items.length === 0 ? (
                    <p className="muted p-3 text-xs">No available files match this search.</p>
                  ) : (
                    fileSearchPage.items.map((file) => {
                      const alreadyAdded = cart.some((item) => item.id === file.id);
                      const kind =
                        file.recordKind ??
                        (file.documentSize === 'A0' || file.fileType === 'Map' ? 'Map' : 'File');
                      return (
                        <div
                          key={file.id}
                          className="flex items-center justify-between gap-3 border-b border-base p-3 last:border-b-0"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-accent">
                                {ref(file)}
                              </span>
                              <Badge tone={kind === 'Map' ? 'info' : 'neutral'}>{kind}</Badge>
                            </div>
                            <p className="mt-1 truncate text-sm font-medium">{file.subject}</p>
                            <p className="muted mt-0.5 text-[11px]">
                              {barcode ? `${file.fileNumber} · ` : ''}
                              {file.location}
                            </p>
                            <p className="muted mt-1 text-[11px]">
                              E-office: {file.eOfficeReference?.trim() || 'Not linked'}
                            </p>
                          </div>
                          <Button
                            className="min-h-8 px-3 text-xs"
                            variant="ghost"
                            disabled={alreadyAdded}
                            onClick={() => {
                              setCart((current) =>
                                current.some((item) => item.id === file.id)
                                  ? current
                                  : [...current, file],
                              );
                              setError(null);
                              setFileSearch('');
                            }}
                          >
                            {alreadyAdded ? 'Added' : 'Add'}
                          </Button>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            <div className="mt-5">
              {cart.length === 0 ? (
                <div className="rounded-xl border border-dashed border-base p-6 text-center">
                  <p className="text-sm font-semibold">No files on this receipt</p>
                  <p className="muted mt-2 text-xs">
                    {barcode
                      ? 'Scan a barcode to start building the receipt.'
                      : 'Search for a file above to start building the receipt.'}
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {cart.map((file) => (
                    <li
                      key={file.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-base bg-[var(--rr-bg)] p-3"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-semibold text-accent">{ref(file)}</p>
                        <p className="mt-1 truncate text-sm font-semibold">{file.subject}</p>
                        <p className="muted mt-0.5 text-[11px]">{file.location}</p>
                        <p className="muted mt-1 text-[11px]">
                          E-office: {file.eOfficeReference?.trim() || 'Not linked'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((current) => current.filter((item) => item.id !== file.id))
                        }
                        className="focus-ring rounded-lg p-1.5 text-[var(--rr-danger)] hover:bg-[var(--rr-surface-2)]"
                        aria-label={`Remove ${ref(file)}`}
                      >
                        <Trash size={15} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </div>

        <Card>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">2. Borrower and terms</p>
              <p className="muted mt-1 text-xs">
                {cart.length} file(s) ready · next receipt{' '}
                <span className="font-mono">{nextReceipt}</span>
              </p>
            </div>
            <ClipboardText size={22} className="text-accent" />
          </div>

          <div className="mt-5 space-y-4">
            <Field label="Borrower type">
              <SelectInput
                value={borrowerType}
                onChange={(event) =>
                  setBorrowerType(event.target.value as 'Employee' | 'Depositor')
                }
              >
                <option value="Employee">Registered employee</option>
                <option value="Depositor">Walk-in depositor</option>
              </SelectInput>
            </Field>

            {borrowerType === 'Employee' ? (
              <EmployeeCombobox
                text={employeeQuery}
                selected={employee}
                onTextChange={(text) => {
                  setEmployeeQuery(text);
                  if (employeeCode) setEmployeeCode('');
                }}
                onSelect={(picked) => {
                  setEmployeeCode(picked.employeeCode);
                  setEmployeeQuery(`${picked.employeeCode} · ${picked.name}`);
                }}
                onClear={() => setEmployeeCode('')}
                hint="Results appear as you type — pick one, or leave the typed name to record it as written."
              />
            ) : (
              <Field
                label="Depositor code"
                htmlFor="issue-depositor"
                required
                hint="Legacy depositor_code, e.g. a mobile or reference number."
              >
                <TextInput
                  id="issue-depositor"
                  value={depositorCode}
                  onChange={(event) => setDepositorCode(event.target.value)}
                  className="font-mono"
                  placeholder="06429800661"
                />
              </Field>
            )}

            <Field
              label="Purpose"
              htmlFor="issue-purpose"
              hint="Shown on the receipt and the movement log."
            >
              <TextInput
                id="issue-purpose"
                value={purpose}
                onChange={(event) => setPurpose(event.target.value)}
                placeholder="Pension settlement verification"
              />
            </Field>

            <FormGrid>
              <Field label="Due date" htmlFor="issue-due" required>
                <TextInput
                  id="issue-due"
                  type="date"
                  value={dueAt}
                  onChange={(event) => setDueAt(event.target.value)}
                />
              </Field>
              <Field label="Remark" htmlFor="issue-remark">
                <TextInput
                  id="issue-remark"
                  value={remark}
                  onChange={(event) => setRemark(event.target.value)}
                  placeholder="Optional"
                />
              </Field>
            </FormGrid>

            {error && <Flash tone="danger" text={error} onDismiss={() => setError(null)} />}

            <div className="flex flex-wrap gap-2">
              <Button
                className="flex-1"
                disabled={
                  !allowed('issue.issue') ||
                  cart.length === 0 ||
                  scanning ||
                  committing ||
                  (borrowerType === 'Employee' &&
                    employeeCode.length === 0 &&
                    employeeQuery.trim().length === 0) ||
                  (borrowerType === 'Depositor' && depositorCode.trim().length === 0)
                }
                icon={<CheckCircle size={17} />}
                onClick={() => void commit()}
              >
                {committing ? 'Committing…' : 'Confirm issue'}
              </Button>
              <Button variant="ghost" onClick={() => setCart([])} icon={<Plus size={17} />}>
                Clear list
              </Button>
            </div>

            <div className="rounded-xl bg-accent-soft p-4">
              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-accent">
                <WarningCircle size={14} /> Guards applied
              </p>
              <ul className="muted mt-2 space-y-1 text-xs leading-6">
                <li>· The {barcode ? 'barcode' : 'file'} must exist in the registry.</li>
                <li>· File must be Available — issued and digitized files are refused.</li>
                <li>
                  · The same {barcode ? 'barcode' : 'file'} cannot appear twice on one receipt.
                </li>
                <li>· Employee and depositor code are both mandatory.</li>
              </ul>
            </div>
          </div>
        </Card>
      </div>

      <BorrowerPanel page={borrowers} onPage={setBorrowerPage} />
    </div>
  );
}

function BorrowerPanel({
  page,
  onPage,
}: {
  page: Page<BorrowerRow>;
  onPage: (page: number) => void;
}) {
  const rows = page.items;
  return (
    <Card padding={false} className="overflow-hidden">
      <div className="border-b border-base p-5">
        <p className="text-sm font-semibold">Open borrower list</p>
        <p className="muted mt-1 text-xs">
          `borrow_list` equivalent — every borrower with files still out, oldest due first.
        </p>
      </div>
      {page.total === 0 ? (
        <div className="p-6">
          <EmptyState
            title="Nothing is out on loan"
            description="Every receipt has been returned in full."
          />
        </div>
      ) : (
        <>
          {/* E7: the full table needs 760px, so below md the same rows render
              as cards instead of forcing a sideways scroll on a phone. */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-[var(--rr-bg)] text-xs uppercase tracking-wider muted">
                <tr>
                  <th className="px-5 py-3">Borrower</th>
                  <th className="px-5 py-3">Code</th>
                  <th className="px-5 py-3">Department</th>
                  <th className="px-5 py-3">Files out</th>
                  <th className="px-5 py-3">Oldest due</th>
                  <th className="px-5 py-3">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rr-border)]">
                {rows.map((row) => (
                  <tr key={row.employeeCode} className="hover:bg-[var(--rr-bg)]">
                    <td className="px-5 py-4 font-semibold">{row.name}</td>
                    <td className="px-5 py-4 font-mono text-xs">{row.employeeCode}</td>
                    <td className="px-5 py-4">{row.department}</td>
                    <td className="px-5 py-4">{row.openFiles}</td>
                    <td className="px-5 py-4 text-xs muted">{row.oldestDue}</td>
                    <td className="px-5 py-4">
                      {row.overdue ? (
                        <Badge tone="danger">Overdue</Badge>
                      ) : (
                        <Badge tone="info">Open</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-[var(--rr-border)] md:hidden">
            {rows.map((row) => (
              <li key={row.employeeCode} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{row.name}</p>
                    <p className="muted mt-0.5 font-mono text-xs">{row.employeeCode}</p>
                    <p className="muted mt-0.5 text-xs">{row.department}</p>
                  </div>
                  {row.overdue ? (
                    <Badge tone="danger">Overdue</Badge>
                  ) : (
                    <Badge tone="info">Open</Badge>
                  )}
                </div>
                <p className="muted mt-2 text-xs">
                  {row.openFiles} file(s) out · oldest due {row.oldestDue}
                </p>
              </li>
            ))}
          </ul>
          {page.total > page.pageSize && (
            <Pagination
              page={page.page}
              pageSize={page.pageSize}
              total={page.total}
              onPage={onPage}
              label="borrowers"
            />
          )}
        </>
      )}
    </Card>
  );
}

function defaultDueDate(): string {
  const date = new Date();
  date.setDate(date.getDate() + 14);
  return date.toISOString().slice(0, 10);
}
