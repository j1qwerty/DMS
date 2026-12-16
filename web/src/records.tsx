import { lazy, Suspense, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Plus,
  SlidersHorizontal,
  Search,
  Download,
  Eye,
  Trash2,
  Undo2,
  Pencil,
  ScanLine,
  FileText,
  MessageSquareText,
} from 'lucide-react';
import {
  Action,
  Badge,
  Button,
  DataTable,
  Field,
  Form,
  Header,
  Load,
  Modal,
  Select,
  Timeline,
  Tip,
  download,
  fmt,
  number,
  save,
  t,
  useApp,
  useParamsState,
  useRead,
  type Choice,
  type Column,
  type Page,
} from './core';
import { toast } from 'sonner';
import { Upload } from './upload';
const Studio = lazy(() => import('./Studio'));
const Viewer = lazy(() => import('./Viewer')),
  Placement = lazy(() => import('./Placement'));
export type Asset = {
  id: number;
  name: string;
  current: boolean;
  edition: number;
  parentId: number | null;
  sourceOnly: boolean;
  size: number;
  review: string;
  state: string;
  progress: number;
  error: string;
  sha: string;
  version: number;
  bytes: number;
  count: number | null;
  at: string;
  actorId: number;
  mime: string;
  provenance: string;
};
export type RecordRow = {
  id: number;
  number: string;
  title: string;
  department: number;
  institution: number;
  kind: number;
  size: number;
  status: string;
  maker: number;
  version: number;
  revision: number;
  batchId: number | null;
  at: string;
  updated: string;
  reason: string;
  legacy: string;
  label: string;
  first?: number;
  documentPages?: number;
  mapPages?: number;
  documents?: number;
  maps?: number;
  firstMap?: number;
  office?: { status: string; receipt: string } | null;
  physical?: string;
};
export type Detail = Omit<RecordRow, 'physical'> & {
  affiliation: number;
  metadata: string;
  templateId: number | null;
  files: Asset[];
  events: React.ComponentProps<typeof Timeline>['events'];
  deliveries: { revision: number; status: string; mode: string; receipt: string }[];
  physical?: { shelf: number; physical: string; position: string };
};
type Hit = {
  matchingPages: number;
  entryId: number;
  assetId: number;
  page: number;
  name: string;
  edition: number;
};
type Schema = {
  key: string;
  en: string;
  hi: string;
  type: string;
  required: boolean;
  help?: string;
  helpHi?: string;
  min?: number;
  max?: number;
  pattern?: string;
  options?: { code: string; en: string; hi: string }[];
};
type Area = 'records' | 'review' | 'search';
const queryString = (values: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(values).map(([k, v]) => [k, String(v)])).toString();
export default function Records({ area = 'records' }: { area?: Area }) {
  const id = Number(useLocation().pathname.split('/')[2]);
  const { params } = useParamsState();
  const { can } = useApp();
  if (id) return <RecordPage id={id} />;
  if (area !== 'records' || !(can('records.delete') || can('records.restore')))
    return <Register area={area} />;
  const deleted = params.get('tab') === 'deleted';
  return (
    <>
      <div className="tabs" role="tablist" aria-label={t('Documents view', 'दस्तावेज़ दृश्य')}>
        <Link className={!deleted ? 'active' : ''} aria-current={!deleted ? 'page' : undefined} to="/records">
          {t('All documents', 'सभी दस्तावेज़')}
        </Link>
        <Link className={deleted ? 'active' : ''} aria-current={deleted ? 'page' : undefined} to="/records?tab=deleted">
          {t('Deleted', 'हटाए गए')}
        </Link>
      </div>
      {deleted ? <Deleted /> : <Register area={area} />}
    </>
  );
}
type DeletedRow = RecordRow & {
  deletedAt: string;
  expires: string;
  deletion?: { actor: string; reason: string };
};
function Removal({
  row,
  recover = false,
  close,
  done,
}: {
  row: Pick<RecordRow, 'id' | 'title' | 'number' | 'version'>;
  recover?: boolean;
  close: () => void;
  done: () => void;
}) {
  const { user } = useApp();
  const action = recover
    ? t('Restore document', 'दस्तावेज़ बहाल करें')
    : t('Move to Deleted', 'हटाए गए में भेजें');
  return (
    <Modal title={action} close={close}>
      <Form
        action={action}
        submit={async (d) => {
          const reason = String(d.get('reason') ?? '').trim();
          if (!reason) throw Error(t('A reason is required', 'कारण आवश्यक है'));
          await save('/records/' + row.id + (recover ? '/recover' : '/delete'), {
            version: row.version,
            reason,
          });
          toast.success(
            recover
              ? t('Document restored', 'दस्तावेज़ बहाल हुआ')
              : t('Moved to Deleted', 'हटाए गए में भेजा गया'),
          );
          done();
        }}
      >
        <strong>
          {row.title} · {row.number}
        </strong>
        <p>
          {recover
            ? t(
                'All files and versions will return to the previous workflow stage.',
                'सभी फ़ाइलें और संस्करण पिछली स्थिति में वापस आएँगे।',
              )
            : t(
                'This removes the entire record, including its documents, maps and earlier versions. Recovery is available for ',
                'यह पूरा अभिलेख, मानचित्र और पुराने संस्करण हटाता है। बहाली की अवधि ',
              ) +
              user.retentionDays +
              t(
                ' days. After that, files are permanently deleted.',
                ' दिन है। इसके बाद फ़ाइलें स्थायी रूप से मिट जाएँगी।',
              )}
        </p>
        <Field
          label={
            recover
              ? t('Reason for restoring *', 'बहाली का कारण *')
              : t('Reason for deletion *', 'हटाने का कारण *')
          }
        >
          <textarea name="reason" rows={3} maxLength={1000} required />
        </Field>
      </Form>
    </Modal>
  );
}
function Deleted() {
  const { params, change, url } = useParamsState(),
    { can } = useApp();
  const query = useRead<Page<DeletedRow>>('/records/deleted' + url);
  const [row, select] = useState<DeletedRow>();
  const [showFilters, setShowFilters] = useState(true);
  return (
    <div className="stack">
      <Header
        title={t('Deleted documents', 'हटाए गए दस्तावेज़')}
        sub={t(
          'Restore a document before its deadline to recover all its versions.',
          'सभी संस्करण बहाल करने के लिए अंतिम तारीख से पहले दस्तावेज़ बहाल करें।',
        )}
      >
        <Button
          variant={showFilters ? 'soft' : 'outline'}
          aria-expanded={showFilters}
          onClick={() => setShowFilters((v) => !v)}
        >
          <SlidersHorizontal size={15} />
          {showFilters ? t('Hide filters', 'फ़िल्टर छुपाएँ') : t('Show filters', 'फ़िल्टर दिखाएँ')}
        </Button>
      </Header>
      {showFilters && (
        <form
          className="card row compact-card"
          key={url}
          onSubmit={(e) => {
            e.preventDefault();
            change({ q: String(new FormData(e.currentTarget).get('q') ?? '') });
          }}
        >
          <input
            className="grow"
            name="q"
            aria-label={t('File name or record number', 'फ़ाइल का नाम या अभिलेख संख्या')}
            defaultValue={params.get('q') ?? ''}
            placeholder={t('File name or record number', 'फ़ाइल का नाम या अभिलेख संख्या')}
          />
          <Button type="submit">
            <Search />
            {t('Search', 'खोजें')}
          </Button>
          {params.get('q') && (
            <Button variant="ghost" onClick={() => change({ q: '' })}>
              {t('Clear', 'साफ करें')}
            </Button>
          )}
        </form>
      )}
      <Load query={query}>
        {(p) => (
          <DataTable
            rows={p.items}
            page={p}
            identify={(r) => r.id}
            columns={[
              [
                t('File name', 'फ़ाइल का नाम'),
                (r) => (
                  <>
                    <b>{r.title}</b>
                    <small>{r.number}</small>
                  </>
                ),
              ],
              [t('Status', 'स्थिति'), (r) => <Badge value={r.status} />],
              [
                t('Deleted by', 'हटाने वाला'),
                (r) => (
                  <>
                    {r.deletion?.actor}
                    <small>{fmt(r.deletedAt)}</small>
                  </>
                ),
                { sortValue: (r) => Date.parse(r.deletedAt) || 0 },
              ],
              [t('Reason', 'कारण'), (r) => r.deletion?.reason],
              [
                t('Restore before', 'बहाली की समय सीमा'),
                (r) => fmt(r.expires),
                { sortValue: (r) => Date.parse(r.expires) || 0 },
              ],
              [
                t('Actions', 'कार्य'),
                (r) =>
                  Date.parse(r.expires) <= Date.now() ? (
                    t('Expired', 'अवधि समाप्त')
                  ) : can('records.restore') ? (
                    <Button variant="outline" onClick={() => select(r)}>
                      <Undo2 />
                      {t('Restore', 'बहाल करें')}
                    </Button>
                  ) : null,
              ],
            ]}
          />
        )}
      </Load>
      {row && (
        <Removal row={row} recover close={() => select(undefined)} done={() => select(undefined)} />
      )}
    </div>
  );
}
export function Filters({ area }: { area: Area }) {
  const { params, set } = useParamsState(),
    { choices, catalog, flags } = useApp();
  const [expanded, show] = useState(area === 'search' || params.has('department'));
  const people: Choice[] = catalog.people.map((p) => [p.id, p.name]);
  const field = (key: string, label: string, items?: Choice[], type = 'text') => (
    <Field label={label}>
      {items ? (
        <Select
          items={items}
          name={key}
          placeholder={t('Any', 'सभी')}
          defaultValue={params.get(key) ?? ''}
        />
      ) : (
        <input type={type} name={key} defaultValue={params.get(key) ?? ''} />
      )}
    </Field>
  );
  return (
    <form
      className="card stack"
      key={params.toString()}
      onSubmit={(e) => {
        e.preventDefault();
        const next = new URLSearchParams();
        new FormData(e.currentTarget).forEach((v, k) => {
          if (v) next.set(k, String(v));
        });
        set(next);
      }}
    >
      <div className="row">
        <input
          className="grow"
          name="q"
          aria-label={t('Search', 'खोजें')}
          defaultValue={params.get('q') ?? ''}
          placeholder={t(
            'Record number, title, file name or text inside files',
            'अभिलेख संख्या, शीर्षक, फ़ाइल नाम या पाठ',
          )}
        />
        <Button
          variant={expanded ? 'soft' : 'outline'}
          aria-expanded={expanded}
          onClick={() => show(!expanded)}
        >
          <SlidersHorizontal />
          {t('Filters', 'फ़िल्टर')}
        </Button>
        <Button type="submit">
          <Search />
          {t('Search', 'खोजें')}
        </Button>
      </div>
      <div className={expanded ? 'filters' : 'hidden'}>
        {field('number', t('Record number', 'अभिलेख संख्या'))}
        {field('department', t('Department', 'विभाग'), choices('Department'))}
        {field('institution', t('Institution', 'संस्था'), choices('Institution'))}
        {field('kind', t('Record type', 'प्रकार'), choices('Kind'))}
        {field('affiliation', t('Affiliation', 'संबद्धता'), choices('Affiliation'))}
        {field(
          'status',
          t('Status', 'स्थिति'),
          choices('Status').filter(
            ([k]) => area !== 'review' || ['Indexed', 'Pending Verification'].includes(String(k)),
          ),
        )}
        {field(
          'size',
          t('Paper size', 'आकार'),
          choices('Size').filter(([, name]) => flags.maps || name !== 'A0'),
        )}
        {flags.maps &&
          field('category', t('Contains', 'संलग्न फ़ाइलें'), [
            ['maps', t('Maps', 'मानचित्र')],
            ['documents', t('Documents', 'दस्तावेज़')],
          ])}
        {field('batch', t('Batch ID', 'बैच आईडी'), undefined, 'number')}
        {field('maker', t('Maker', 'निर्माता'), people)}
        {field('capturedBy', t('Captured by', 'स्कैनकर्ता'), people)}
        {field('verifiedBy', t('Verified by', 'सत्यापनकर्ता'), people)}
        {field('date', t('Date basis', 'तिथि प्रकार'), [
          ['created', t('Created', 'निर्मित')],
          ['captured', t('Captured', 'स्कैन')],
          ['verified', t('Verified', 'सत्यापित')],
          ['uploaded', t('Uploaded', 'अपलोड')],
        ])}
        {field('from', t('From', 'से'), undefined, 'date')}
        {field('to', t('Through', 'तक'), undefined, 'date')}
        {field(
          'field',
          t('Metadata field', 'मेटाडेटा फ़ील्ड'),
          [
            ...new Set(
              catalog.templates.flatMap((x) =>
                (JSON.parse(x.schema) as Schema[]).map((f) => f.key),
              ),
            ),
          ].map((k) => [k, k]),
        )}
        {field('value', t('Field value', 'मान'), undefined, 'text')}
        {field('sort', t('Sort by', 'क्रम'), [
          ['number', t('Number', 'संख्या')],
          ['title', t('Title', 'शीर्षक')],
        ])}
      </div>
      {(expanded || params.size > 0) && (
        <div className="spread">
          <small>
            {t('Search includes all accessible file versions.', 'सभी उपलब्ध फ़ाइल संस्करण खोजे जाते हैं।')}
          </small>
          <Button variant="ghost" onClick={() => set({})}>
            {t('Clear all', 'साफ करें')}
          </Button>
        </div>
      )}
    </form>
  );
}
export function recordQuery(params: URLSearchParams, area: Area) {
  const p = new URLSearchParams(params);
  p.delete('new');
  if (area === 'review') p.set('review', 'true');
  for (const k of ['from', 'to'])
    if (p.get(k)) {
      const d = new Date(p.get(k)! + 'T00:00:00');
      if (k === 'to') d.setDate(d.getDate() + 1);
      p.set(k, d.toISOString());
    }
  return '/records?' + p;
}
function Register({ area }: { area: Area }) {
  const { can, flags, label, person } = useApp(),
    { params, change, dismiss } = useParamsState(),
    nav = useNavigate();
  const [removing, remove] = useState<RecordRow>();
  const [showFilters, setShowFilters] = useState(true);
  const q = useRead<Page<RecordRow> & { hits: Hit[] }>(recordQuery(params, area)),
    [selected, select] = useState<number[]>([]);
  const title = {
    records: t('Documents', 'दस्तावेज़'),
    review: t('Verification', 'सत्यापन'),
    search: t('File search', 'फ़ाइल खोज'),
  }[area];
  const base = '/' + area + '/';
  return (
    <>
      <Header
        title={title}
        sub={
          area === 'review'
            ? t(
                'Indexed records are ready for submission. Decide submitted revisions only.',
                'अनुक्रमित अभिलेख पहले जमा करें। फिर सत्यापन करें।',
              )
            : undefined
        }
      >
        <Button
          variant={showFilters ? 'soft' : 'outline'}
          aria-expanded={showFilters}
          onClick={() => setShowFilters((v) => !v)}
        >
          <SlidersHorizontal size={15} />
          {showFilters
            ? t('Hide filters & sorts', 'फ़िल्टर व क्रम छुपाएँ')
            : t('Show filters & sorts', 'फ़िल्टर व क्रम दिखाएँ')}
        </Button>
        {can('records.create') && area !== 'review' && (
          <Button onClick={() => change({ new: 1 })}>
            <Plus />
            {t('New record', 'नया अभिलेख')}
          </Button>
        )}
      </Header>
      <div className="stack">
        {showFilters && <Filters area={area} />}
        {selected.length > 0 && (
          <div className="spread card">
            <b>
              {selected.length} {t('selected', 'चुने गए')}
            </b>
            <div className="row">
              {can('batches.assign') && (
                <Link to={'/batches?add=' + selected.join(',')}>
                  {t('Add to batch', 'बैच में जोड़ें')}
                </Link>
              )}
              {flags.physical && can('issue.issue') && (
                <Link to={'/physical?tab=receipts&issue=' + selected.join(',')}>
                  {t('Issue', 'निर्गम')}
                </Link>
              )}
              <Button variant="outline" onClick={() => select([])}>
                {t('Clear', 'हटाएँ')}
              </Button>
            </div>
          </div>
        )}
        <Load query={q}>
          {(p) => {
            const href = (r: RecordRow, h?: Hit) =>
              base +
              r.id +
              '?' +
              queryString({
                file: h?.assetId ?? r.first ?? '',
                page: h?.page ?? 1,
                q: params.get('q') ?? '',
              });
            const attachments = (r: RecordRow, maps: boolean) => {
              const count = maps ? r.maps : r.documents;
              const id = maps ? r.firstMap : r.first;
              if (!count || !id) return '—';
              const pages = maps ? r.mapPages : r.documentPages;
              const caption =
                number(count) +
                (count === 1 ? t(' file', ' फ़ाइल') : t(' files', ' फ़ाइलें')) +
                (maps ? ' · A0' : '');
              const info = (
                <>
                  <span className="attachment-count">
                    <FileText />
                    {caption}
                  </span>
                  <small>
                    {number(pages ?? 0)} {pages === 1 ? t('page', 'पृष्ठ') : t('pages', 'पृष्ठ')}
                  </small>
                </>
              );
              return can('documents.preview') ? (
                <Link
                  to={
                    base + r.id + '?' + queryString({ file: id, page: 1, q: params.get('q') ?? '' })
                  }
                  aria-label={
                    (maps ? t('Maps', 'मानचित्र') : t('Documents', 'दस्तावेज़')) + ' · ' + caption
                  }
                >
                  {info}
                </Link>
              ) : (
                info
              );
            };
            const columns: Column<RecordRow>[] = [
              [
                t('File name', 'फ़ाइल का नाम'),
                (r) => (
                  <>
                    <Link className="record-name" to={base + r.id}>
                      {r.title}
                    </Link>
                    <small>
                      {r.number} · {label(r.kind)}
                    </small>
                    {r.legacy && <small>{r.legacy}</small>}
                    {p.hits
                      .filter((h) => h.entryId === r.id)
                      .map((h) => (
                        <Link className="hitlink" key={h.assetId + '-' + h.page} to={href(r, h)}>
                          <FileText />
                          {h.name} · v{h.edition} · {t('p.', 'पृ.')} {h.page}
                          {h.matchingPages > 1 && ' +' + (h.matchingPages - 1)}
                        </Link>
                      ))}
                  </>
                ),
              ],
              [
                t('Department', 'विभाग'),
                (r) => (
                  <>
                    <span className="register-department">{label(r.department)}</span>
                    <small>{label(r.institution)}</small>
                  </>
                ),
              ],
              [t('Documents', 'दस्तावेज़'), (r) => attachments(r, false), { sortValue: (r) => r.documents ?? 0 }],
              [
                t('Status', 'स्थिति'),
                (r) => (
                  <>
                    <Badge value={r.status} />
                    {r.reason && r.reason !== r.office?.receipt && <small>{r.reason}</small>}
                  </>
                ),
                { sortValue: (r) => r.status },
              ],
              [
                t('Maker', 'निर्माता'),
                (r) => (
                  <>
                    <span className="register-maker">{person(r.maker)}</span>
                    <small>{fmt(r.at)}</small>
                    {r.batchId && <small>#{r.batchId}</small>}
                  </>
                ),
                { sortValue: (r) => person(r.maker) },
              ],
            ];
            if (flags.maps)
              columns.splice(3, 0, [
                t('Maps', 'मानचित्र'),
                (r) => attachments(r, true),
                { sortValue: (r) => r.maps ?? 0 },
              ]);
            if (flags.delivery)
              columns.splice(flags.maps ? 5 : 4, 0, [
                'e-Office',
                (r) =>
                  r.office?.receipt ? (
                    <>
                      <small>{t('Receipt ID', 'रसीद आईडी')}</small>
                      <b>{r.office.receipt}</b>
                    </>
                  ) : r.office ? (
                    <Badge
                      value={
                        r.office.status === 'Pending' ? t('Queued', 'कतार में') : r.office.status
                      }
                    />
                  ) : r.status === 'Verified' ? (
                    t('Ready to queue', 'कतार के लिए तैयार')
                  ) : (
                    '—'
                  ),
              ]);
            if (flags.barcode) columns.push([t('Barcode', 'बारकोड'), (r) => r.label]);
            columns.push([
              t('Actions', 'कार्य'),
              (r) => {
                const h = p.hits.find((h) => h.entryId === r.id);
                return (
                  <div className="row record-actions">
                    {r.first && can('documents.preview') && (
                      <Link
                        className="btn outline"
                        to={href(r, h)}
                        title={t('View', 'देखें')}
                        aria-label={t('View', 'देखें') + ' ' + r.number}
                      >
                        <Eye />
                      </Link>
                    )}
                    {r.first && can('documents.download') && (
                      <Action
                        variant="ghost"
                        aria-label={t('Download', 'डाउनलोड')}
                        run={() =>
                          download(
                            '/files/' + (h?.assetId ?? r.first) + '/download',
                            h?.name ?? r.number,
                          )
                        }
                      >
                        <Download />
                      </Action>
                    )}
                    {area === 'records' && can('records.delete') && (
                      <Button
                        variant="ghost"
                        aria-label={t('Delete', 'हटाएँ') + ' ' + r.number}
                        title={t('Delete', 'हटाएँ')}
                        onClick={() => remove(r)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                );
              },
            ]);
            return (
              <DataTable
                className="register-table"
                initiallyHidden={window.innerWidth < 1380 ? [t('Maker', 'निर्माता')] : []}
                key={document.documentElement.lang}
                columns={columns}
                rows={p.items}
                page={p}
                identify={(r) => r.id}
                select={
                  can('batches.assign') || (flags.physical && can('issue.issue'))
                    ? select
                    : undefined
                }
                selected={selected}
                empty={t(
                  'No matching records. Change the filters or create a record.',
                  'कोई अभिलेख नहीं। फ़िल्टर बदलें या अभिलेख बनाएँ।',
                )}
              />
            );
          }}
        </Load>
      </div>
      {removing && (
        <Removal
          row={removing}
          close={() => remove(undefined)}
          done={() => {
            select(selected.filter((id) => id !== removing.id));
            remove(undefined);
          }}
        />
      )}
      {params.has('new') && (
        <Editor close={() => dismiss('new')} done={(id) => nav(base + id, { replace: true })} />
      )}
    </>
  );
}
function Editor({ r, close, done }: { r?: Detail; close: () => void; done: (id: number) => void }) {
  const { choices, catalog, flags } = useApp(),
    [key] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState(r?.kind ?? Number(choices('Kind')[0]?.[0])),
    [aff, setAff] = useState(r?.affiliation ?? Number(choices('Affiliation')[0]?.[0]));
  const valid = catalog.templates.filter((x) => x.active && x.kind === kind);
  const schema = r
    ? catalog.templates.find((x) => x.id === r.templateId)
    : (valid.find((x) => x.affiliation === aff) ?? valid.find((x) => !x.affiliation));
  const fields: Schema[] = JSON.parse(schema?.schema ?? '[]'),
    values = JSON.parse(r?.metadata ?? '{}') as Record<string, string | string[]>;
  const input = (f: Schema) => {
    const name = 'meta-' + f.key,
      initial = values[f.key],
      items: Choice[] = f.options?.map((o) => [o.code, t(o.en, o.hi)]) ?? [];
    if (f.type === 'boolean')
      return (
        <Select
          name={name}
          placeholder="—"
          items={[
            [1, t('Yes', 'हाँ')],
            [0, t('No', 'नहीं')],
          ]}
          defaultValue={initial == null ? '' : Number(initial)}
        />
      );
    if (f.type === 'multiselect' || f.type === 'dropdown')
      return (
        <Select
          multiple={f.type === 'multiselect'}
          name={name}
          items={items}
          placeholder={f.type === 'dropdown' ? '—' : undefined}
          defaultValue={initial}
        />
      );
    return (
      <input
        type={f.type}
        name={name}
        defaultValue={initial}
        pattern={f.pattern ?? undefined}
        min={f.type === 'number' ? f.min : undefined}
        max={f.type === 'number' ? f.max : undefined}
        maxLength={f.type === 'text' ? (f.max ?? undefined) : undefined}
        step="any"
      />
    );
  };
  return (
    <Modal wide title={r ? r.number : t('Create draft', 'प्रारूप बनाएँ')} close={close}>
      <Form
        action={t('Save draft', 'सहेजें')}
        submit={async (d) => {
          const metadata: Record<string, unknown> = {};
          for (const f of fields) {
            const k = 'meta-' + f.key,
              v = d.get(k);
            if (v !== '' && v != null)
              metadata[f.key] =
                f.type === 'number'
                  ? Number(v)
                  : f.type === 'boolean'
                    ? v === '1'
                    : f.type === 'multiselect'
                      ? d.getAll(k)
                      : v;
          }
          const result = await save<{ id: number }>(
            r ? '/records/' + r.id : '/records',
            {
              request: key,
              version: r?.version ?? 0,
              title: d.get('title'),
              legacy: d.get('legacy'),
              label: d.get('label'),
              department: r?.department ?? Number(d.get('Department')),
              institution: r?.institution ?? Number(d.get('Institution')),
              kind,
              affiliation: aff,
              size: r?.size ?? Number(d.get('Size')),
              fields: metadata,
            },
            r ? 'PUT' : 'POST',
          );
          done(result.id);
        }}
      >
        <div className="grid2">
          <Field wide label={t('File name *', 'फ़ाइल का नाम *')}>
            <input name="title" required maxLength={500} defaultValue={r?.title} />
          </Field>
          {(['Department', 'Institution', 'Kind', 'Affiliation', 'Size'] as const).map((g, i) => (
            <Field
              key={g}
              label={
                [
                  t('Department', 'विभाग'),
                  t('Institution', 'संस्था'),
                  t('Record type', 'प्रकार'),
                  t('Affiliation', 'संबद्धता'),
                  t('Default document size', 'दस्तावेज़ का मूल आकार'),
                ][i] + ' *'
              }
            >
              <Select
                required
                disabled={!!r}
                name={g}
                items={choices(g).filter(
                  ([id]) =>
                    g !== 'Size' ||
                    id === r?.size ||
                    catalog.masters.find((m) => m.id === id)?.code !== 'A0',
                )}
                defaultValue={
                  r?.[g.toLowerCase() as 'size'] ??
                  (g === 'Size' ? choices('Size').find(([, v]) => v === 'A4')?.[0] : undefined)
                }
                onChange={(e) => {
                  if (g === 'Kind') setKind(+e.target.value);
                  if (g === 'Affiliation') setAff(+e.target.value);
                }}
              />
            </Field>
          ))}
          <Field label={t('Legacy reference', 'पुराना संदर्भ')}>
            <input name="legacy" defaultValue={r?.legacy ?? ''} />
          </Field>
          {flags.barcode && (
            <Field label={t('Barcode', 'बारकोड')}>
              <input name="label" defaultValue={r?.label ?? ''} />
            </Field>
          )}
        </div>
        {schema && (
          <div key={schema.id} className="stack">
            <h3>
              {t('Index fields', 'अनुक्रमण फ़ील्ड')} · v{schema.revision}
              <Tip>
                {t(
                  'Starred fields are required when indexing. You can save the draft now.',
                  'तारांकित फ़ील्ड अनुक्रमण के समय आवश्यक हैं।',
                )}
              </Tip>
            </h3>
            <div className="grid2">
              {fields.map((f) => (
                <Field key={f.key} label={t(f.en, f.hi) + (f.required ? ' *' : '')}>
                  {input(f)}
                  <small>{t(f.help ?? '', f.helpHi ?? '')}</small>
                </Field>
              ))}
            </div>
          </div>
        )}
      </Form>
    </Modal>
  );
}
export function RecordPage({ id }: { id: number }) {
  const query = useRead<Detail>('/records/' + id, 15000);
  return <Load query={query}>{(r) => <RecordBody r={r} />}</Load>;
}
function RecordBody({ r }: { r: Detail }) {
  const { can, catalog, flags, label, person } = useApp(),
    { params, change, dismiss } = useParamsState(),
    nav = useNavigate();
  const [dialog, show] = useState(''),
    close = () => show('');
  const mapSize = catalog.masters.find((m) => m.group === 'Size' && m.code === 'A0')?.id;
  const editable = ['Draft', 'In Progress', 'Captured', 'Rework'].includes(r.status);
  const selected = r.files.find((f) => f.id === Number(params.get('file')));
  const current = r.files.filter((f) => f.current);
  const schema = catalog.templates.find((x) => x.id === r.templateId),
    fields: Schema[] = JSON.parse(schema?.schema ?? '[]'),
    values = JSON.parse(r.metadata);
  const commands: [string, string, string[], string][] = [
    ['start', 'records.edit', ['Draft', 'Rework'], t('Start work', 'कार्य शुरू करें')],
    ['capture', 'documents.capture', ['In Progress'], t('Finish capture', 'स्कैन पूर्ण')],
    ['index', 'records.index', ['Captured'], t('Mark indexed', 'अनुक्रमित करें')],
    ['submit', 'records.submit', ['Indexed'], t('Submit for verification', 'सत्यापन हेतु भेजें')],
    ['approve', 'review.approve', ['Pending Verification'], t('Approve', 'स्वीकार')],
    ['reject', 'review.reject', ['Pending Verification'], t('Reject', 'अस्वीकार')],
    ['rework', 'review.rework', ['Pending Verification'], t('Send for rework', 'सुधार हेतु भेजें')],
    [
      'deliver',
      'delivery.queue',
      ['Verified'],
      t('Queue for e-Office upload', 'ई-ऑफिस अपलोड कतार में जोड़ें'),
    ],
    ['archive', 'records.archive', ['Uploaded'], t('Archive', 'संग्रहित करें')],
    ['restore', 'records.restore', ['Archived'], t('Restore', 'बहाल करें')],
    ['reopen', 'records.restore', ['Verified', 'Rejected', 'Indexed'], t('Reopen', 'पुनः खोलें')],
  ];
  const studio = r.files.find((f) => f.id === Number(params.get('studio')));
  const review = r.files.find((f) => dialog === 'pdf-' + f.id);
  if (
    studio?.current &&
    (flags.maps || studio.size !== mapSize) &&
    editable &&
    can('studio.edit') &&
    can('documents.preview')
  )
    return (
      <Suspense fallback={<div className="skeleton" />}>
        <Studio
          record={r}
          file={studio}
          close={() => dismiss('studio', { sheet: '' })}
          published={(id) =>
            change({ studio: '', sheet: '', file: id, page: 1, q: '', textSource: '' }, false, true)
          }
        />
      </Suspense>
    );
  const command = commands.find((c) => c[0] === dialog);
  const latestRemarkEvent = r.events.find((e) => e.reason && e.reason.trim().length > 0);
  const lastRemark = r.reason?.trim() || latestRemarkEvent?.reason?.trim() || '';
  const lastRemarkBy = r.reason?.trim()
    ? (r.events.find((e) => e.reason?.trim() === r.reason.trim()) ?? latestRemarkEvent)
    : latestRemarkEvent;
  const remarkCount = r.events.filter((e) => e.reason && e.reason.trim().length > 0).length;
  return (
    <div className="stack">
      <Header
        title={r.title}
        sub={
          r.number +
          ' · ' +
          t('Revision', 'संस्करण') +
          ' ' +
          r.revision +
          ' · ' +
          person(r.maker) +
          ' · ' +
          fmt(r.at)
        }
        belowActions={
          lastRemark ? (
            <div className="header-remark" role="note" aria-label={t('Last remark', 'अंतिम टिप्पणी')}>
              <MessageSquareText />
              <div>
                <small>
                  {t('Last remark', 'अंतिम टिप्पणी')}
                  {lastRemarkBy ? ` · ${lastRemarkBy.actor} (${lastRemarkBy.action})` : ''}
                </small>
                <span>{lastRemark}</span>
              </div>
            </div>
          ) : null
        }
      >
        <Badge value={r.status} />
        {selected && (
          <Button
            variant="outline"
            onClick={() =>
              change({ file: '', page: '', q: '', textSource: '', ocrTab: '' }, false, true)
            }
          >
            {t('Close viewer', 'व्यूअर बंद करें')}
          </Button>
        )}
        {editable && can('records.edit') && (
          <Button variant="outline" onClick={() => show('edit')}>
            <Pencil />
            {t('Edit', 'संपादन')}
          </Button>
        )}
        {can('records.delete') && (
          <Button variant="danger" onClick={() => show('delete')}>
            <Trash2 />
            {t('Delete', 'हटाएँ')}
          </Button>
        )}
        {commands
          .filter(
            ([op, key, states]) =>
              can(key) && states.includes(r.status) && (op !== 'deliver' || flags.delivery),
          )
          .map(([op, , , text]) => (
            <Button
              key={op}
              variant={
                op === 'reject'
                  ? 'danger'
                  : ['rework', 'reopen'].includes(op)
                    ? 'outline'
                    : 'primary'
              }
              onClick={() => show(op)}
            >
              {text}
            </Button>
          ))}
      </Header>
      {selected && can('documents.preview') && (
        <Suspense fallback={<div className="skeleton" />}>
          <Viewer
            key={selected.id}
            record={r}
            file={selected}
            map={selected.size === mapSize && flags.maps}
            editable={editable}
          />
        </Suspense>
      )}
      <div className="split">
        <div className="stack">
          <section className="card stack">
            <div className="spread">
              <h2>
                {flags.maps
                  ? t('Documents, maps & versions', 'दस्तावेज़, मानचित्र और संस्करण')
                  : t('Files & versions', 'फ़ाइल और संस्करण')}
              </h2>
              <small>
                {current.some((f) => f.count == null)
                  ? '—'
                  : number(current.reduce((n, f) => n + (f.count ?? 0), 0))}{' '}
                {t('pages', 'पृष्ठ')} · {(current.reduce((n, f) => n + f.bytes, 0) / 1e6).toFixed(2)}{' '}
                MB
              </small>
            </div>
            {flags.maps && (
              <small>
                {t(
                  'Documents and A0 maps are separate files. Each has its own pages and version history.',
                  'दस्तावेज़ और A0 मानचित्र अलग फ़ाइलें हैं। दोनों के पृष्ठ और संस्करण अलग रहते हैं।',
                )}
              </small>
            )}
            {r.files
              .filter((f) => !f.sourceOnly)
              .sort((a, b) => Number(a.size === mapSize) - Number(b.size === mapSize))
              .map((f) => (
                <article key={f.id} className="fileitem">
                  <div className="spread">
                    <b>
                      {f.size === mapSize && flags.maps
                        ? t('Map', 'मानचित्र')
                        : t('Document', 'दस्तावेज़')}{' '}
                      · {label(f.size)} · v{f.edition}
                      <small>{f.name}</small>
                    </b>
                    <Badge
                      value={
                        f.sourceOnly
                          ? t('Source', 'स्रोत')
                          : !f.current
                            ? t('Previous', 'पुराना')
                            : f.state
                      }
                    />
                  </div>
                  <small>
                    {f.count ?? '—'} {t('pages', 'पृष्ठ')} · {number(f.bytes)} B · {person(f.actorId)}{' '}
                    · {fmt(f.at)}
                  </small>
                  {f.parentId && (
                    <small>
                      {t('Based on', 'मूल')}{' '}
                      <Button
                        variant="ghost"
                        onClick={() => change({ file: f.parentId!, page: 1, textSource: '' })}
                      >
                        v{r.files.find((x) => x.id === f.parentId)?.edition}
                      </Button>{' '}
                      · {f.review}
                    </small>
                  )}
                  <details>
                    <summary>SHA-256</summary>
                    <code>{f.sha}</code>
                    {f.provenance && <p>{f.provenance}</p>}
                  </details>
                  {f.error && <p>{f.error}</p>}
                  {['Queued', 'Running'].includes(f.state) && (
                    <progress value={f.progress} max={f.count ?? 1} />
                  )}
                  <div className="row">
                    {can('documents.preview') && (
                      <Button
                        variant="outline"
                        onClick={() => change({ file: f.id, page: 1, textSource: '' })}
                      >
                        <Eye />
                        {t('Preview', 'पूर्वावलोकन')}
                      </Button>
                    )}
                    {can('documents.download') && (
                      <Action
                        variant="ghost"
                        run={() => download('/files/' + f.id + '/download', f.name)}
                      >
                        <Download />
                        {t('Download', 'डाउनलोड')}
                      </Action>
                    )}
                    {editable &&
                      f.current &&
                      f.state === 'Completed' &&
                      (flags.maps || f.size !== mapSize) &&
                      can('studio.edit') &&
                      can('documents.preview') && (
                        <Button variant="soft" onClick={() => change({ studio: f.id }, false)}>
                          {t('Edit pages', 'पृष्ठ संपादन')}
                        </Button>
                      )}
                    {f.current &&
                      f.review === 'Pending' &&
                      can('documents.review') &&
                      ['Captured', 'Indexed', 'Pending Verification'].includes(r.status) && (
                        <Button variant="outline" onClick={() => show('pdf-' + f.id)}>
                          {t('Review PDF', 'PDF समीक्षा')}
                        </Button>
                      )}
                    {editable &&
                      (f.current || f.sourceOnly) &&
                      ['Completed', 'Failed'].includes(f.state) &&
                      can('documents.retry') && (
                        <Action
                          ask={t('Rerun recognition?', 'पाठ फिर पहचानें?')}
                          variant="ghost"
                          run={() =>
                            save('/files/' + f.id + '/retry', {
                              version: f.version,
                              recordVersion: r.version,
                            })
                          }
                        >
                          {t('Redo file OCR', 'फ़ाइल OCR फिर करें')}
                        </Action>
                      )}
                  </div>
                </article>
              ))}
            {!current.length && <p>{t('No files attached.', 'कोई फ़ाइल संलग्न नहीं।')}</p>}
            {editable && can('documents.capture') && (
              <>
                <Upload record={r} />
                {r.size !== mapSize && (
                  <Link className="btn soft" to={'/capture?record=' + r.id}>
                    <ScanLine />
                    {t('Open capture studio', 'स्कैन स्टूडियो')}
                  </Link>
                )}
              </>
            )}
          </section>
          {flags.delivery && r.deliveries.length > 0 && (
            <section className="card stack">
              <h2>e-Office</h2>
              {r.deliveries.map((d) => (
                <p key={d.revision}>
                  v{d.revision} · {d.mode} ·{' '}
                  <Badge value={d.status === 'Pending' ? 'Upload Pending' : d.status} />{' '}
                  {d.receipt && ' · ' + d.receipt}
                </p>
              ))}
            </section>
          )}
          {(flags.physical || flags.barcode) && (
            <Suspense>
              <Placement r={r} />
            </Suspense>
          )}
        </div>
        <div className="stack">
          <section className="card stack">
            <h2>{t('Record details', 'अभिलेख विवरण')}</h2>
            <div className="grid2">
              {[
                [t('Department', 'विभाग'), label(r.department)],
                [t('Institution', 'संस्था'), label(r.institution)],
                [t('Type', 'प्रकार'), label(r.kind)],
                [t('Affiliation', 'संबद्धता'), label(r.affiliation)],
                [t('Paper size', 'आकार'), label(r.size)],
                [t('Reference', 'संदर्भ'), r.legacy],
                [t('Template', 'टेम्पलेट'), schema ? 'v' + schema.revision : '—'],
                [t('Batch', 'बैच'), r.batchId],
                ...fields.map((f) => [t(f.en, f.hi), String(values[f.key] ?? '—')]),
              ].map(([k, v], i) => (
                <div key={i}>
                  <small>{k}</small>
                  {v || '—'}
                </div>
              ))}
            </div>
          </section>
          <section className="card stack">
            <div className="spread">
              <h2>{t('Verification & history', 'सत्यापन और इतिहास')}</h2>
              <small>
                {r.events.length} {t('steps', 'चरण')} · {remarkCount} {t('remarks', 'टिप्पणियाँ')}
              </small>
            </div>
            <Timeline events={r.events} />
          </section>
        </div>
      </div>
      {review && (
        <Modal title={review.name + ' · v' + review.edition} close={close}>
          <Form
            confirmText={t('Save PDF review?', 'PDF समीक्षा सहेजें?')}
            submit={async (d) => {
              await save('/files/' + review.id + '/review', {
                version: review.version,
                recordVersion: r.version,
                decision: d.get('decision'),
                reason: d.get('reason'),
              });
              close();
            }}
          >
            <Field label={t('Decision', 'निर्णय')}>
              <Select
                name="decision"
                items={[
                  ['Approved', t('Approve PDF', 'PDF स्वीकार करें')],
                  ['Rejected', t('Reject PDF', 'PDF अस्वीकार करें')],
                ]}
              />
            </Field>
            <Field label={t('Remarks', 'टिप्पणी')}>
              <textarea name="reason" />
            </Field>
          </Form>
        </Modal>
      )}
      {dialog === 'edit' && <Editor r={r} close={close} done={close} />}
      {dialog === 'delete' && (
        <Removal row={r} close={close} done={() => nav('/records', { replace: true })} />
      )}
      {command && (
        <Modal title={command[3]} close={close}>
          <Form
            action={command[3]}
            submit={async (d) => {
              await save('/records/' + r.id + '/' + dialog, {
                version: r.version,
                reason: d.get('reason'),
                quality: d.has('quality'),
                metadata: d.has('metadata'),
                pages: d.has('pages'),
              });
              close();
            }}
          >
            <p>
              {r.number} · v{r.revision}
            </p>
            {dialog === 'approve' &&
              [
                ['quality', t('Document quality checked', 'गुणवत्ता जाँची')],
                ['metadata', t('Metadata verified', 'मेटाडेटा सत्यापित')],
                ['pages', t('Page count and checksums checked', 'पृष्ठ संख्या और चेकसम जाँचे')],
              ].map(([k, v]) => (
                <label className="row" key={k}>
                  <input required type="checkbox" name={k} />
                  {v}
                </label>
              ))}
            <Field label={t('Remarks', 'टिप्पणी')}>
              <textarea
                name="reason"
                required={['reject', 'rework', 'restore', 'reopen'].includes(dialog)}
              />
            </Field>
          </Form>
        </Modal>
      )}
    </div>
  );
}
