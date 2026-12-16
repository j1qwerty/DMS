import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Plus, SlidersHorizontal } from 'lucide-react';
import {
  Action,
  Badge,
  Button,
  DataTable,
  Field,
  Form,
  Header,
  History,
  Load,
  Modal,
  Select,
  Tip,
  download,
  fmt,
  number,
  save,
  statusTone,
  t,
  useApp,
  useParamsState,
  useRead,
  type Page,
  type Choice,
} from './core';
type Batch = {
  id: number;
  name: string;
  source: string;
  priority: string;
  operator?: number;
  department: number;
  institution: number;
  status: string;
  version: number;
  due?: string;
  remarks: string;
};
type BatchRow = {
  batch: Batch;
  records: number;
  pages: number;
  files: number;
  captured: number;
  indexed: number;
  verified: number;
  rejected: number;
  rework: number;
  failed: number;
  uploaded: number;
};
type Job = {
  id: number;
  revision: number;
  entryId: number;
  status: string;
  attempts: number;
  receipt: string;
  error: string;
  mode: string;
  version: number;
  updated: string;
  manifest: string;
};
type Row = {
  at: string;
  dept: number;
  actor: number;
  reference: string;
  status: string;
  detail: string;
  count: number;
  pages: number;
};
const list = (s: string) =>
  s
    .split(',')
    .map((v) => +v.trim())
    .filter((v) => v > 0);
function Filter({
  values,
  open,
  onToggle,
}: {
  values: string[];
  open?: boolean;
  onToggle?: () => void;
}) {
  const { params, change } = useParamsState();
  const [internalOpen, setInternalOpen] = useState(true);
  const shown = open ?? internalOpen;
  const toggle = onToggle ?? (() => setInternalOpen((v) => !v));
  const hasFilter = Boolean(params.get('q') || params.get('status'));
  if (!shown) {
    return (
      <div className="spread filter-collapsed">
        <div className="row">
          <Button variant="outline" onClick={toggle}>
            <SlidersHorizontal size={15} />
            {t('Show filters & search', 'फ़िल्टर व खोज दिखाएँ')}
          </Button>
          {hasFilter && (
            <span className="badge primary">
              {[params.get('q'), params.get('status')].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
        {hasFilter && (
          <Button variant="ghost" onClick={() => change({ q: '', status: '' })}>
            {t('Clear', 'साफ करें')}
          </Button>
        )}
      </div>
    );
  }
  return (
    <form
      className="card row"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        change({ q: String(data.get('q')), status: String(data.get('status')) });
      }}
    >
      <input
        className="grow"
        aria-label={t('Search', 'खोजें')}
        name="q"
        defaultValue={params.get('q') ?? ''}
        placeholder={t('Search', 'खोजें')}
      />
      <Select
        name="status"
        aria-label={t('Status', 'स्थिति')}
        items={values.map((x) => [x, x])}
        placeholder={t('All statuses', 'सभी स्थितियाँ')}
        defaultValue={params.get('status') ?? ''}
      />
      <Button type="submit" variant="outline">
        {t('Filter', 'फ़िल्टर')}
      </Button>
      {hasFilter && (
        <Button variant="ghost" onClick={() => change({ q: '', status: '' })}>
          {t('Clear', 'साफ करें')}
        </Button>
      )}
      <Button variant="ghost" onClick={toggle}>
        <SlidersHorizontal size={15} />
        {t('Hide', 'छुपाएँ')}
      </Button>
    </form>
  );
}
function Batches() {
  const { catalog, choices, can, person } = useApp(),
    { params, url, change } = useParamsState();
  const [edit, set] = useState<Batch | null | undefined>(),
    q = useRead<Page<BatchRow>>('/batches' + url, 30000);
  const close = () => set(undefined),
    selected = params.get('add') ?? '';
  return (
    <div className="stack">
      <Header
        title={t('Batches', 'बैच')}
        sub={
          selected
            ? t('Choose a batch to add the selected records.', 'चयनित अभिलेख जोड़ने के लिए बैच चुनें।')
            : undefined
        }
      >
        {can('batches.manage') && (
          <Button onClick={() => set(null)}>
            <Plus />
            {t('New batch', 'नया बैच')}
          </Button>
        )}
      </Header>
      <Filter
        values={[
          'Draft',
          'Assigned',
          'In Progress',
          'Ready for Review',
          'Completed',
          'On Hold',
          'Cancelled',
        ]}
      />
      <Load query={q}>
        {(p) => (
          <DataTable
            rows={p.items}
            page={p}
            columns={[
              [
                t('Batch', 'बैच'),
                (x) => (
                  <>
                    <Link to={'/search?batch=' + x.batch.id}>
                      #{x.batch.id} · {x.batch.name}
                    </Link>
                    <small>
                      {x.batch.source} · {x.batch.priority} · {x.batch.due}
                    </small>
                  </>
                ),
                { sortValue: (x) => x.batch.id },
              ],
              [t('Operator', 'ऑपरेटर'), (x) => person(x.batch.operator)],
              [t('Status', 'स्थिति'), (x) => <Badge value={x.batch.status} />],
              [
                t('Records / files / pages', 'अभिलेख / फ़ाइल / पृष्ठ'),
                (x) => [x.records, x.files, x.pages].join(' / '),
                { sortValue: (x) => x.records },
              ],
              [
                t('Progress', 'प्रगति'),
                (x) => (
                  <>
                    <progress max={x.records || 1} value={x.verified} />
                    <small>
                      {x.captured} {t('captured', 'स्कैन')} · {x.indexed} {t('indexed', 'अनुक्रमित')} ·{' '}
                      {x.verified} {t('verified', 'सत्यापित')}
                    </small>
                    <small>
                      {x.rejected} {t('rejected', 'अस्वीकृत')} · {x.rework} {t('rework', 'सुधार')} ·{' '}
                      {x.failed} {t('failed', 'विफल')} · {x.uploaded} {t('uploaded', 'अपलोड')}
                    </small>
                  </>
                ),
                { sortValue: (x) => (x.records ? x.verified / x.records : 0) },
              ],
              [
                '',
                (x) => (
                  <div className="row">
                    <Button variant="outline" onClick={() => set(x.batch)}>
                      {t('Details', 'विवरण')}
                    </Button>
                    {can('documents.capture') && (
                      <Link to={'/capture?batch=' + x.batch.id}>{t('Capture', 'स्कैन')}</Link>
                    )}
                  </div>
                ),
              ],
            ]}
          />
        )}
      </Load>
      {edit === null && (
        <Modal title={t('New batch', 'नया बैच')} close={close}>
          <Form
            submit={async (d) => {
              const b = await save<Batch>('/batches', {
                ...Object.fromEntries(d),
                institution: Number(d.get('institution')),
                department: Number(d.get('department')),
                due: d.get('due') || null,
              });
              set(b);
            }}
          >
            <Field label={t('Name', 'नाम')}>
              <input name="name" required />
            </Field>
            <Field label={t('Department', 'विभाग')}>
              <Select name="department" items={choices('Department')} />
            </Field>
            <Field label={t('Institution', 'संस्था')}>
              <Select name="institution" items={choices('Institution')} />
            </Field>
            <Field label={t('Capture source', 'स्कैन स्रोत')}>
              <input name="source" required />
            </Field>
            <Field label={t('Priority', 'प्राथमिकता')}>
              <Select items={['Normal', 'High', 'Urgent'].map((x) => [x, x])} name="priority" />
            </Field>
            <Field label={t('Due', 'नियत तिथि')}>
              <input type="date" name="due" />
            </Field>
            <Field label={t('Remarks', 'टिप्पणी')}>
              <input name="remarks" />
            </Field>
          </Form>
        </Modal>
      )}
      {edit && (
        <Modal title={'#' + edit.id + ' · ' + edit.name} close={close}>
          <div className="stack">
            <p>{edit.remarks}</p>
            {can('batches.assign') && !['Completed', 'Cancelled'].includes(edit.status) && (
              <Form
                confirmText={t('Update this assignment?', 'यह कार्य बदलें?')}
                submit={async (d) => {
                  await save(
                    '/batches/' + edit.id,
                    {
                      version: edit.version,
                      operator: Number(d.get('operator')) || null,
                      add: list(String(d.get('add'))),
                      remove: list(String(d.get('remove'))),
                      reason: d.get('reason'),
                      status: d.get('status'),
                    },
                    'PUT',
                  );
                  change({ add: '' });
                  close();
                }}
              >
                <Field label={t('Operator', 'ऑपरेटर')}>
                  <Select
                    name="operator"
                    items={catalog.people
                      .filter(
                        (p) => p.capture && (!p.department || p.department === edit.department),
                      )
                      .map((p) => [p.id, p.name])}
                    defaultValue={edit.operator ?? ''}
                    placeholder={t('Unassigned', 'अनिर्धारित')}
                  />
                </Field>
                <div className="row">
                  <Link to="/records">
                    {t('Select records in the register', 'रजिस्टर में अभिलेख चुनें')}
                  </Link>
                  <Tip>
                    {t(
                      'Select rows, then choose Add to batch. The record IDs will appear here.',
                      'पंक्तियाँ चुनें और बैच में जोड़ें। आईडी यहाँ आएँगी।',
                    )}
                  </Tip>
                </div>
                <Field label={t('Add record IDs', 'जोड़ने की आईडी')}>
                  <input name="add" defaultValue={selected} />
                </Field>
                <Field label={t('Remove record IDs', 'हटाने की आईडी')}>
                  <input name="remove" />
                </Field>
                <Field label={t('Action', 'कार्य')}>
                  <Select
                    name="status"
                    items={[
                      ['', t('Assign or resume', 'सौंपें या फिर शुरू करें')],
                      ['On Hold', t('Pause', 'रोकें')],
                      ['Cancelled', t('Cancel batch', 'बैच रद्द करें')],
                    ]}
                  />
                </Field>
                <Field label={t('Reason', 'कारण')}>
                  <input name="reason" required />
                </Field>
              </Form>
            )}
            <History area="Batch" id={edit.id} />
          </div>
        </Modal>
      )}
    </div>
  );
}
function Delivery() {
  const { url } = useParamsState(),
    { can } = useApp(),
    [edit, set] = useState<Job>(),
    [op, action] = useState('');
  const q = useRead<{
    counts: { status: string; count: number }[];
    results: Page<{ number: string; title: string; job: Job }>;
  }>('/deliveries' + url, 20000);
  const states = ['Pending', 'In Progress', 'Succeeded', 'Failed'];
  const open = (j: Job, k: string) => {
    set(j);
    action(k);
  };
  return (
    <div className="stack">
      <Header
        title={t('e-Office delivery', 'ई-ऑफिस वितरण')}
        sub={t(
          'Queue a verified revision from its record. Confirm only after receiving a reference.',
          'सत्यापित अभिलेख से भेजें। संदर्भ मिलने के बाद ही पुष्टि करें।',
        )}
      />
      <Filter values={states} />
      <Load query={q}>
        {(data) => (
          <>
            <div className="metrics">
              {states.map((s) => (
                <Link
                  key={s}
                  to={'/delivery?status=' + encodeURIComponent(s)}
                  className={`card metric pastel pastel-${statusTone(s)}`}
                >
                  <span className="spread">
                    <Badge value={s === 'Pending' ? 'Upload Pending' : s} />
                  </span>
                  <strong>{number(data.counts.find((x) => x.status === s)?.count ?? 0)}</strong>
                  <small>{s}</small>
                </Link>
              ))}
            </div>
            <DataTable
              rows={data.results.items}
              page={data.results}
              columns={[
                [
                  t('Record', 'अभिलेख'),
                  (x) => (
                    <Link to={'/records/' + x.job.entryId}>
                      {x.number} · v{x.job.revision}
                    </Link>
                  ),
                ],
                [t('Mode', 'माध्यम'), (x) => x.job.mode],
                [
                  t('Status', 'स्थिति'),
                  (x) => (
                    <>
                      <Badge value={x.job.status === 'Pending' ? 'Upload Pending' : x.job.status} />
                      <small>{x.job.error || x.job.receipt}</small>
                    </>
                  ),
                ],
                [t('Attempts', 'प्रयास'), (x) => x.job.attempts, { sortValue: (x) => x.job.attempts }],
                [
                  t('Updated', 'परिवर्तन'),
                  (x) => fmt(x.job.updated),
                  { sortValue: (x) => Date.parse(x.job.updated) || 0 },
                ],
                [
                  t('Actions', 'कार्य'),
                  ({ job: j }) => (
                    <div className="row">
                      <Button variant="ghost" onClick={() => open(j, '')}>
                        {t('History', 'इतिहास')}
                      </Button>
                      {j.status === 'Pending' && can('delivery.run') && (
                        <Button onClick={() => open(j, 'run')}>{t('Start', 'आरंभ')}</Button>
                      )}
                      {j.status === 'In Progress' &&
                        j.mode === 'File Export' &&
                        can('documents.download') &&
                        can('delivery.run') && (
                          <Action
                            variant="outline"
                            run={() =>
                              download(
                                '/deliveries/' + j.id + '/package',
                                'export-' + j.id + '.zip',
                              )
                            }
                          >
                            <Download />
                            {t('Package', 'पैकेज')}
                          </Action>
                        )}
                      {['In Progress', 'Failed'].includes(j.status) && can('delivery.confirm') && (
                        <Button onClick={() => open(j, 'confirm')}>
                          {t('Confirm receipt', 'प्राप्ति पुष्टि')}
                        </Button>
                      )}
                      {j.status === 'In Progress' && can('delivery.run') && (
                        <Button variant="outline" onClick={() => open(j, 'fail')}>
                          {t('Mark failed', 'विफल')}
                        </Button>
                      )}
                      {j.status === 'Failed' && can('delivery.retry') && (
                        <Button onClick={() => open(j, 'retry')}>{t('Retry', 'पुनः प्रयास')}</Button>
                      )}
                    </div>
                  ),
                ],
              ]}
            />
          </>
        )}
      </Load>
      {edit && (
        <Modal title={'#' + edit.id + ' · ' + edit.mode} close={() => set(undefined)}>
          <div className="stack">
            <code>{edit.manifest}</code>
            {op && (
              <Form
                action={op}
                confirmText={t('Proceed with this delivery action?', 'वितरण कार्य करें?')}
                submit={async (d) => {
                  await save('/deliveries/' + edit.id + '/' + op, {
                    version: edit.version,
                    reference: d.get('reference'),
                  });
                  set(undefined);
                }}
              >
                {op !== 'run' && (
                  <Field
                    label={
                      op === 'confirm'
                        ? t('External receipt', 'बाहरी रसीद')
                        : op === 'retry'
                          ? t('Reconciliation evidence', 'मिलान प्रमाण')
                          : t('Failure reason', 'विफलता कारण')
                    }
                  >
                    <input name="reference" required />
                  </Field>
                )}
              </Form>
            )}
            <History area="Delivery" id={edit.id} />
          </div>
        </Modal>
      )}
    </div>
  );
}
function Reports() {
  const { can, choices, person, label, catalog, flags } = useApp(),
    { params, set } = useParamsState();
  const [showFilters, setShowFilters] = useState(true);
  const types: Choice[] = [
    ['registry', t('Registry', 'रजिस्टर')],
    ['productivity', t('Productivity', 'उत्पादकता')],
    ['batches', t('Batches', 'बैच')],
    ['verification', t('Verification', 'सत्यापन')],
    ['rejections', t('Rejections & rework', 'अस्वीकृति और सुधार')],
  ];
  if (flags.delivery) types.push(['uploads', t('Upload status', 'अपलोड स्थिति')]);
  if (can('audit.view'))
    types.push(
      ['activity', t('User activity', 'उपयोगकर्ता गतिविधि')],
      ['audit', t('Audit', 'ऑडिट')],
    );
  if (can('issue.view') && flags.physical)
    types.push(
      ['movements', t('Movements', 'आवागमन')],
      ['issues', t('Issues', 'निर्गम')],
      ['returns', t('Returns', 'वापसी')],
      ['overdue', t('Overdue files', 'अतिदेय फ़ाइलें')],
      ['occupancy', t('Room occupancy', 'कक्ष भराव')],
    );
  const name = params.get('name') ?? 'registry',
    filters = new URLSearchParams(params);
  filters.delete('name');
  filters.set('lang', t('en', 'hi'));
  for (const key of ['from', 'to'])
    if (filters.get(key)) {
      const d = new Date(filters.get(key) + 'T00:00:00');
      if (key === 'to') d.setDate(d.getDate() + 1);
      filters.set(key, d.toISOString());
    }
  const path = '/reports/' + name + '?' + filters;
  const q = useRead<{
    summary: { status: string; count: number; distinct: number; pages: number }[];
    results: Page<Row>;
  }>(path);
  return (
    <div className="stack">
      <Header title={t('Reports', 'रिपोर्ट')}>
        <Button
          variant={showFilters ? 'soft' : 'outline'}
          aria-expanded={showFilters}
          onClick={() => setShowFilters((v) => !v)}
        >
          <SlidersHorizontal size={15} />
          {showFilters ? t('Hide filters', 'फ़िल्टर छुपाएँ') : t('Show filters', 'फ़िल्टर दिखाएँ')}
        </Button>
        {can('reports.export') &&
          ['xlsx', 'pdf'].map((ext) => (
            <Action
              key={ext}
              variant="outline"
              run={() => download(path + '&format=' + ext, name + '.' + ext)}
            >
              <Download />
              {ext.toUpperCase()}
            </Action>
          ))}
      </Header>
      {showFilters && (
        <form
          className="card stack compact-card"
          key={params.toString()}
          onSubmit={(e) => {
            e.preventDefault();
            const p = new URLSearchParams();
            new FormData(e.currentTarget).forEach((v, k) => {
              if (v) p.set(k, String(v));
            });
            set(p);
          }}
        >
          <div className="filters">
            <Field label={t('Report', 'रिपोर्ट')}>
              <Select
                items={types}
                value={name}
                onChange={(e) => set({ name: e.target.value })}
                name="name"
              />
            </Field>
            <Field label={t('Department', 'विभाग')}>
              <Select
                items={choices('Department')}
                name="department"
                placeholder="—"
                defaultValue={params.get('department') ?? ''}
              />
            </Field>
            {!['overdue', 'occupancy'].includes(name) && (
              <Field label={t('User', 'उपयोगकर्ता')}>
                <Select
                  name="user"
                  items={catalog.people.map((p) => [p.id, p.name])}
                  placeholder="—"
                  defaultValue={params.get('user') ?? ''}
                />
              </Field>
            )}
            <Field label={t('Status', 'स्थिति')}>
              <input name="status" defaultValue={params.get('status') ?? ''} />
            </Field>
            {['from', 'to'].map((k, i) => (
              <Field key={k} label={i ? t('Through', 'तक') : t('From', 'से')}>
                <input name={k} type="date" defaultValue={params.get(k) ?? ''} />
              </Field>
            ))}
          </div>
          <div className="row end">
            <Button variant="ghost" onClick={() => set({ name })}>
              {t('Clear', 'साफ करें')}
            </Button>
            <Button type="submit">{t('Apply', 'लागू करें')}</Button>
          </div>
        </form>
      )}
      <Load query={q}>
        {(data) => (
          <>
            {data.summary.length > 0 && (
              <div className="report-summary" aria-label={t('Report summary', 'रिपोर्ट सारांश')}>
                {data.summary.map((s) => (
                  <article
                    className={`card report-stat pastel pastel-${statusTone(s.status)}`}
                    key={s.status}
                  >
                    <div className="spread">
                      <Badge value={s.status} />
                      <small>
                        {number(s.pages)} {t('pages', 'पृष्ठ')}
                      </small>
                    </div>
                    <strong>
                      {number(s.count)} / {number(s.distinct)}{' '}
                      <small>{t('unique', 'अद्वितीय')}</small>
                    </strong>
                  </article>
                ))}
              </div>
            )}
            <DataTable
              rows={data.results.items}
              page={data.results}
              columns={[
                [t('Date', 'तिथि'), (x) => fmt(x.at), { sortValue: (x) => Date.parse(x.at) || 0 }],
                [t('Reference', 'संदर्भ'), (x) => x.reference],
                [t('Department', 'विभाग'), (x) => label(x.dept)],
                [t('User', 'उपयोगकर्ता'), (x) => person(x.actor)],
                [t('Status', 'स्थिति'), (x) => <Badge value={x.status} />],
                [t('Details', 'विवरण'), (x) => x.detail],
                [
                  name === 'uploads' ? t('Attempts', 'प्रयास') : t('Count', 'संख्या'),
                  (x) => x.count,
                  { sortValue: (x) => x.count },
                ],
                [t('Pages', 'पृष्ठ'), (x) => x.pages, { sortValue: (x) => x.pages }],
              ]}
            />
          </>
        )}
      </Load>
    </div>
  );
}
export default function Desk({ area }: { area: string }) {
  return area === 'reports' ? <Reports /> : area === 'delivery' ? <Delivery /> : <Batches />;
}
