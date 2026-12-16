import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock3, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import {
  Action,
  Badge,
  Button,
  DataTable,
  Field,
  Header,
  Load,
  Modal,
  Select,
  fmt,
  t,
  useApp,
  useParamsState,
  useRead,
  type Page,
} from '../core';
type EventRow = {
  id: number;
  at: string;
  actor: string;
  actorId: number;
  role: string;
  department: number | null;
  action: string;
  category: string;
  recordNumber: string | null;
  entryId: number | null;
  revision: number | null;
  edition: number | null;
  target: string;
  result: string;
  channel: string;
  method: string;
  clientAddress: string | null;
  detail: string;
  correlation: string;
};
function pretty(raw: string) {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
export default function Activities({ embedded = false }: { embedded?: boolean }) {
  const { catalog, choices, label, can, flags } = useApp(),
    { params, set } = useParamsState();
  const [row, inspect] = useState<EventRow>(),
    [showFilters, setShowFilters] = useState(true),
    [advanced, toggle] = useState(params.size > 1);
  const filters = new URLSearchParams(params);
  for (const key of ['from', 'to'])
    if (params.get(key)) {
      const date = new Date(params.get(key) + 'T00:00:00');
      if (key === 'to') date.setDate(date.getDate() + 1);
      filters.set(key, date.toISOString());
    }
  const query = useRead<Page<EventRow> & { before: number }>('/audit?' + filters);
  const tab = params.get('tab') ?? 'all';
  const tabs = [
    ['all', t('All activity', 'सभी गतिविधियाँ')],
    ['records', t('Records & batches', 'अभिलेख और बैच')],
    ['files', t('File access', 'फ़ाइल पहुँच')],
    ['studio', t('Page edits', 'पृष्ठ संपादन')],
    ['ocr', 'OCR'],
    ['review', t('Verification', 'सत्यापन')],
    ['access', t('Sign-ins & security', 'लॉगिन व सुरक्षा')],
    ['admin', t('Administration', 'प्रशासन')],
    ['reports', t('Reports & audit', 'रिपोर्ट व ऑडिट')],
    ['system', t('System', 'सिस्टम')],
    ['failures', t('Failures', 'विफलताएँ')],
  ];
  if (flags.delivery) tabs.splice(6, 0, ['delivery', 'e-Office']);
  if (flags.physical || flags.barcode)
    tabs.splice(6, 0, ['physical', t('Record room', 'अभिलेख कक्ष')]);
  function switchTab(value: string) {
    const p = new URLSearchParams(params);
    p.set('tab', value);
    for (const k of ['page', 'before']) p.delete(k);
    set(p);
  }
  const refresh = async () => {
    if (params.has('before')) {
      const p = new URLSearchParams(params);
      p.delete('before');
      p.delete('page');
      set(p);
    } else await query.refetch();
  };
  return (
    <div className="stack">
      {!embedded && (
        <Header
          title={t('Activities', 'गतिविधियाँ')}
          sub={t('An immutable record of access and changes.', 'पहुँच और बदलाव का अपरिवर्तनीय विवरण।')}
        >
          <Button
            variant={showFilters ? 'soft' : 'outline'}
            aria-expanded={showFilters}
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal size={15} />
            {showFilters ? t('Hide filters', 'फ़िल्टर छुपाएँ') : t('Show filters', 'फ़िल्टर दिखाएँ')}
          </Button>
          <Action variant="outline" run={refresh}>
            <RefreshCw />
            {t('Refresh', 'ताज़ा करें')}
          </Action>
        </Header>
      )}
      <div className="spread">
        <div className="tabs" role="tablist" aria-label={t('Activity categories', 'गतिविधि वर्ग')}>
          {tabs.map(([k, v]) => (
            <button
              role="tab"
              aria-selected={k === tab}
              key={k}
              className={k === tab ? 'active' : ''}
              onClick={() => switchTab(k)}
            >
              {v}
            </button>
          ))}
        </div>
        {embedded && (
          <Button
            variant={showFilters ? 'soft' : 'outline'}
            aria-expanded={showFilters}
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal size={15} />
            {showFilters ? t('Hide filters', 'फ़िल्टर छुपाएँ') : t('Show filters', 'फ़िल्टर दिखाएँ')}
          </Button>
        )}
      </div>
      {showFilters && (
        <form
          className="card stack compact-card"
          key={params.toString()}
          onSubmit={(e) => {
            e.preventDefault();
            const p = new URLSearchParams({ tab });
            new FormData(e.currentTarget).forEach((v, k) => {
              if (v) p.set(k, String(v));
            });
            set(p);
          }}
        >
          <div className="row">
            <input
              className="grow"
              name="q"
              aria-label={t('Search activity', 'गतिविधि खोजें')}
              placeholder={t(
                'Record number, person, action or request ID',
                'अभिलेख संख्या, व्यक्ति, कार्य या अनुरोध आईडी',
              )}
              defaultValue={params.get('q') ?? ''}
            />
            <Button
              variant={advanced ? 'soft' : 'outline'}
              aria-expanded={advanced}
              onClick={() => toggle(!advanced)}
            >
              <SlidersHorizontal />
              {t('Filters', 'फ़िल्टर')}
            </Button>
            <Button type="submit">
              <Search />
              {t('Search', 'खोजें')}
            </Button>
            <Button variant="ghost" onClick={() => set({ tab })}>
              {t('Reset', 'साफ करें')}
            </Button>
          </div>
          <div className={advanced ? 'filters' : 'hidden'}>
            <Field label={t('Actor', 'कर्ता')}>
              <Select
                name="actor"
                placeholder={t('Anyone', 'सभी')}
                items={catalog.people.map((p) => [p.id, p.name])}
                defaultValue={params.get('actor') ?? ''}
              />
            </Field>
            <Field label={t('Department', 'विभाग')}>
              <Select
                name="department"
                placeholder="—"
                items={choices('Department')}
                defaultValue={params.get('department') ?? ''}
              />
            </Field>
            <Field label={t('Action contains', 'कार्य में')}>
              <input
                name="action"
                placeholder="studio.publish"
                defaultValue={params.get('action') ?? ''}
              />
            </Field>
            <Field label={t('Record ID', 'अभिलेख आईडी')}>
              <input
                name="record"
                type="number"
                min="1"
                defaultValue={params.get('record') ?? ''}
              />
            </Field>
            <Field label={t('Outcome', 'परिणाम')}>
              <Select
                name="result"
                placeholder="—"
                items={[
                  ['success', t('Successful', 'सफल')],
                  ['failure', t('Failed', 'विफल')],
                  ['401', '401'],
                  ['403', '403'],
                  ['404', '404'],
                  ['409', '409'],
                  ['500', '500'],
                ]}
                defaultValue={params.get('result') ?? ''}
              />
            </Field>
            <Field label={t('Channel', 'माध्यम')}>
              <Select
                name="channel"
                placeholder="—"
                items={['Web', 'API', 'Worker', 'Capture'].map((x) => [x, x])}
                defaultValue={params.get('channel') ?? ''}
              />
            </Field>
            <Field label={t('Method', 'विधि')}>
              <Select
                name="method"
                placeholder="—"
                items={['GET', 'POST', 'PUT', 'DELETE', 'WORKER'].map((x) => [x, x])}
                defaultValue={params.get('method') ?? ''}
              />
            </Field>
            {['from', 'to'].map((key, i) => (
              <Field key={key} label={i ? t('Through', 'तक') : t('From', 'से')}>
                <input type="date" name={key} defaultValue={params.get(key) ?? ''} />
              </Field>
            ))}
          </div>
        </form>
      )}
      <Load query={query}>
        {(p) => (
          <DataTable
            page={p}
            rows={p.items}
            identify={(r) => r.id}
            columns={[
              [
                t('When', 'समय'),
                (r) => (
                  <>
                    {fmt(r.at)}
                    <small>#{r.id}</small>
                  </>
                ),
                { sortValue: (r) => Date.parse(r.at) || 0 },
              ],
              [
                t('Actor', 'कर्ता'),
                (r) => (
                  <>
                    <b>{r.actor}</b>
                    <small>
                      {r.role} · {label(r.department)}
                    </small>
                  </>
                ),
              ],
              [
                t('Action', 'कार्य'),
                (r) => (
                  <>
                    <Button variant="ghost" onClick={() => inspect(r)}>
                      {r.action}
                    </Button>
                    <small>
                      {r.channel} · {r.method}
                    </small>
                  </>
                ),
              ],
              [
                t('Resource', 'संसाधन'),
                (r) =>
                  r.entryId && can('records.view') ? (
                    <Link to={'/records/' + r.entryId}>
                      {r.recordNumber} {r.edition && ' · v' + r.edition}
                    </Link>
                  ) : (
                    <code>{r.target}</code>
                  ),
              ],
              [
                t('Outcome', 'परिणाम'),
                (r) => (
                  <Badge
                    value={
                      (r.result.startsWith('2') ? t('Success', 'सफल') : t('Failed', 'विफल')) +
                      ' · ' +
                      r.result
                    }
                  />
                ),
              ],
              [
                '',
                (r) => (
                  <Button variant="outline" onClick={() => inspect(r)}>
                    {t('Details', 'विवरण')}
                  </Button>
                ),
              ],
            ]}
          />
        )}
      </Load>
      {row && (
        <Modal title={'#' + row.id + ' · ' + row.action} wide close={() => inspect(undefined)}>
          <div className="stack">
            <div className="spread">
              <h3>
                <Clock3 />
                {fmt(row.at)} · {row.actor} ({row.role})
              </h3>
              <Badge
                value={
                  (row.result.startsWith('2') ? t('Success', 'सफल') : t('Failed', 'विफल')) +
                  ' · ' +
                  row.result
                }
              />
            </div>
            <div className="filters">
              <div className="admin-preview-field">
                <small>{t('Channel & method', 'माध्यम व विधि')}</small>
                <b>
                  {row.channel} · {row.method}
                </b>
              </div>
              <div className="admin-preview-field">
                <small>{t('Target', 'लक्ष्य')}</small>
                <code>{row.target}</code>
              </div>
              {row.recordNumber && (
                <div className="admin-preview-field">
                  <small>{t('Record', 'अभिलेख')}</small>
                  <b>
                    {row.recordNumber} · {t('Revision', 'संस्करण')} {row.revision}
                  </b>
                </div>
              )}
              <div className="admin-preview-field">
                <small>{t('Client & request ID', 'क्लाइंट व अनुरोध')}</small>
                <small>
                  {row.clientAddress || '—'} · {row.correlation}
                </small>
              </div>
            </div>
            {row.detail && <pre className="card">{pretty(row.detail)}</pre>}
            {row.entryId && (
              <Button
                variant="soft"
                onClick={() => {
                  set({ record: String(row.entryId) });
                  inspect(undefined);
                }}
              >
                {t('Show all activity for this record', 'इस अभिलेख की सभी गतिविधियाँ')}
              </Button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
