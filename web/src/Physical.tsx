import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, Building2, Layers, Pencil, Plus, Trash2 } from 'lucide-react';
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
  Timeline,
  fmt,
  save,
  t,
  useApp,
  useParamsState,
  useRead,
  type Page,
} from './core';

export type Place = {
  id: number;
  name: string;
  department: number;
  level: number;
  parent: number | null;
  state: string;
  layout: string;
  version: number;
  capacity?: number | null;
};
export type LocationRow = {
  place: Place;
  count: number;
  occupied?: number;
  capacity?: number | null;
  racks?: number;
  configuredRacks?: number;
};
export type Locations = LocationRow[];
type Receipt = {
  id: number;
  employeeId: number;
  purpose: string;
  version: number;
  state: string;
  at: string;
  due: string;
  lines: { number: string; entryId: number; condition: string; returned: string | null }[];
};
type Lot = {
  id: number;
  version: number;
  department: number;
  reference: string;
  expected: number;
  actual: number | null;
  returned: number;
  signed: boolean;
};
export function path(rows: Locations, place: Place): string {
  const parent = rows.find((x) => x.place.id === place.parent);
  return (parent ? path(rows, parent.place) + ' / ' : '') + place.name;
}
function Occupancy({ row }: { row: LocationRow }) {
  const capacity = row.capacity ?? (row.place.level === 3 ? row.place.capacity : null);
  return (
    <div className="location-occupancy">
      <div className="spread">
        <small>{t('Assigned files', 'आवंटित फ़ाइलें')}</small>
        <strong>
          {row.count.toLocaleString()} / {capacity?.toLocaleString() ?? '—'}
        </strong>
      </div>
      {capacity != null && capacity > 0 ? (
        <div className="occupancy-track" aria-label={t('Assigned capacity', 'आवंटित क्षमता')}>
          <span
            className={row.count > capacity ? 'over' : ''}
            style={{ width: Math.min(100, (row.count / capacity) * 100) + '%' }}
          />
        </div>
      ) : (
        <small>{t('Capacity not fully configured', 'क्षमता पूरी तरह निर्धारित नहीं')}</small>
      )}
      {row.occupied != null && (
        <small>
          {row.occupied.toLocaleString()} {t('on shelf', 'शेल्फ पर')} ·{' '}
          {Math.max(0, row.count - row.occupied).toLocaleString()} {t('away', 'बाहर')}
        </small>
      )}
    </div>
  );
}
function LocationsPage() {
  const { can, choices, label } = useApp(),
    q = useRead<Locations>('/locations'),
    [item, set] = useState<Partial<Place>>(),
    [roomId, setRoom] = useState<number>(),
    [sectionId, setSection] = useState<number>(),
    [almirahId, setAlmirah] = useState<number>(),
    [department, setDepartment] = useState(''),
    [search, setSearch] = useState('');
  const names = [
    t('Room', 'कक्ष'),
    t('Section', 'अनुभाग'),
    t('Almirah', 'अलमारी'),
    t('Rack / shelf', 'रैक / शेल्फ'),
  ];
  const icons = [Building2, Layers, Archive, Layers];
  const manage = can('locations.manage');
  function add(parent?: Place) {
    set(
      parent
        ? { level: parent.level + 1, parent: parent.id, department: parent.department }
        : { level: 0, department: department ? Number(department) : undefined },
    );
  }
  return (
    <div className="stack">
      <div className="card spread location-filter">
        <div className="row wrap">
          <input
            aria-label={t('Find room', 'कक्ष खोजें')}
            placeholder={t('Find room…', 'कक्ष खोजें…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            aria-label={t('Department', 'विभाग')}
            items={choices('Department')}
            placeholder={t('All departments', 'सभी विभाग')}
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
          />
        </div>
        {manage && (
          <Button onClick={() => add()}>
            <Plus />
            {t('Add room', 'कक्ष जोड़ें')}
          </Button>
        )}
      </div>
      <Load query={q}>
        {(rows) => {
          // The pre-upgrade API has only rack-level assigned counts.
          const totals = new Map<number, LocationRow>();
          const byParent = new Map<number, LocationRow[]>();
          for (const row of rows) {
            const parent = row.place.parent;
            if (parent != null) byParent.set(parent, [...(byParent.get(parent) ?? []), row]);
          }
          for (const row of [...rows].sort((a, b) => b.place.level - a.place.level)) {
            const children = (byParent.get(row.place.id) ?? []).map((child) =>
              totals.get(child.place.id)!,
            );
            totals.set(
              row.place.id,
              row.racks != null
                ? row
                : {
                    ...row,
                    count:
                      row.place.level === 3
                        ? row.count
                        : children.reduce((sum, child) => sum + child.count, 0),
                    racks:
                      row.place.level === 3
                        ? 1
                        : children.reduce((sum, child) => sum + (child.racks ?? 0), 0),
                  },
            );
          }
          const locations = rows.map((row) => totals.get(row.place.id)!);
          const rooms = locations.filter(
            ({ place }) =>
              place.level === 0 &&
              (!department || String(place.department) === department) &&
              place.name.toLowerCase().includes(search.trim().toLowerCase()),
          );
          const room = rooms.find(({ place }) => place.id === roomId) ?? rooms[0];
          const children = (p?: Place) =>
            p ? locations.filter((r) => r.place.parent === p.id) : [];
          const sections = children(room?.place);
          const section = sections.find(({ place }) => place.id === sectionId) ?? sections[0];
          const almirahs = children(section?.place);
          const almirah = almirahs.find(({ place }) => place.id === almirahId) ?? almirahs[0];
          const racks = children(almirah?.place);
          function actions(row: LocationRow) {
            const p = row.place;
            const blocked = children(p).length > 0 || row.count > 0;
            return (
              manage && (
                <div className="location-actions">
                  {p.level < 3 && p.state === 'Active' && (
                    <Button variant="soft" onClick={() => add(p)}>
                      <Plus />
                      {names[p.level + 1]}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    title={t('Edit', 'संपादन') + ' ' + p.name}
                    aria-label={t('Edit', 'संपादन') + ' ' + p.name}
                    onClick={() => set(p)}
                  >
                    <Pencil />
                    {t('Edit', 'संपादन')}
                  </Button>
                  <Action
                    variant="ghost"
                    className="location-delete"
                    disabled={blocked}
                    title={
                      blocked
                        ? t(
                            'Remove child locations and file references first',
                            'पहले उप-स्थान और फ़ाइल संदर्भ हटाएँ',
                          )
                        : t('Delete', 'हटाएँ') + ' ' + p.name
                    }
                    aria-label={t('Delete', 'हटाएँ') + ' ' + p.name}
                    ask={t('Delete empty location?', 'खाली स्थान हटाएँ?') + ' ' + p.name}
                    run={() =>
                      save('/locations/' + p.id + '?version=' + p.version, undefined, 'DELETE')
                    }
                  >
                    <Trash2 />
                  </Action>
                </div>
              )
            );
          }
          function cards(
            items: Locations,
            selected: LocationRow | undefined,
            choose: (id: number) => void,
          ) {
            return (
              <div className="location-grid">
                {items.map((row) => {
                  const p = row.place,
                    Icon = icons[p.level];
                  return (
                    <article
                      key={p.id}
                      className={'location-card ' + (p.id === selected?.place.id ? 'selected' : '')}
                    >
                      <button
                        type="button"
                        className="location-select"
                        aria-pressed={p.id === selected?.place.id}
                        onClick={() => choose(p.id)}
                      >
                        <span className="location-icon">
                          <Icon />
                        </span>
                        <span className="location-name">
                          <strong>{p.name}</strong>
                          <small>
                            {p.level === 0 ? label(p.department) : p.layout || names[p.level]}
                          </small>
                        </span>
                        <Badge value={p.state} />
                      </button>
                      {p.level === 0 && p.layout && <small>{p.layout}</small>}
                      <Occupancy row={row} />
                      <small>
                        {children(p).length} {names[p.level + 1]} · {row.racks ?? '—'}{' '}
                        {t('racks', 'रैक')}
                      </small>
                      {actions(row)}
                    </article>
                  );
                })}
              </div>
            );
          }
          return (
            <div className="stack">
              <section className="stack">
                <div className="spread">
                  <h2>
                    {t('Rooms', 'कक्ष')} ({rooms.length})
                  </h2>
                </div>
                {cards(rooms, room, (id) => {
                  setRoom(id);
                  setSection(undefined);
                  setAlmirah(undefined);
                })}
                {!room && (
                  <div className="card">
                    {t(
                      'No rooms match. Add a room or change filters.',
                      'कोई कक्ष नहीं मिला। कक्ष जोड़ें या फ़िल्टर बदलें।',
                    )}
                  </div>
                )}
              </section>
              {room && (
                <section className="card stack location-detail">
                  <div className="spread">
                    <div>
                      <small>{t('Room layout', 'कक्ष विन्यास')}</small>
                      <h2>{room.place.name}</h2>
                    </div>
                    <Badge value={room.place.state} />
                  </div>
                  <h3>
                    {t('Sections', 'अनुभाग')} ({sections.length})
                  </h3>
                  {cards(sections, section, (id) => {
                    setSection(id);
                    setAlmirah(undefined);
                  })}
                  {!section && (
                    <small>
                      {t(
                        'No sections yet. Use Add section on the room.',
                        'कोई अनुभाग नहीं। कक्ष में अनुभाग जोड़ें।',
                      )}
                    </small>
                  )}
                  {section && (
                    <>
                      <h3>
                        {section.place.name} / {t('Almirahs', 'अलमारियाँ')} ({almirahs.length})
                      </h3>
                      {cards(almirahs, almirah, setAlmirah)}
                      {!almirah && <small>{t('No almirahs yet.', 'कोई अलमारी नहीं।')}</small>}
                    </>
                  )}
                  {almirah && (
                    <>
                      <h3>
                        {almirah.place.name} / {t('Racks', 'रैक')} ({racks.length})
                      </h3>
                      <div className="rack-cabinet">
                        {racks.map((row) => (
                          <article className="rack-row" key={row.place.id}>
                            <div className="spread">
                              <strong>{row.place.name}</strong>
                              <Badge value={row.place.state} />
                            </div>
                            <Occupancy row={row} />
                            {row.place.layout && <small>{row.place.layout}</small>}
                            {can('records.view') && (
                              <Link to={'/search?shelf=' + row.place.id}>
                                {t('View assigned files', 'आवंटित फ़ाइलें देखें')} ({row.count})
                              </Link>
                            )}
                            {actions(row)}
                          </article>
                        ))}
                        {!racks.length && <small>{t('No racks yet.', 'कोई रैक नहीं।')}</small>}
                      </div>
                    </>
                  )}
                </section>
              )}
            </div>
          );
        }}
      </Load>
      {item && (
        <Modal
          title={(item.id ? t('Edit ', 'संपादन ') : t('Add ', 'जोड़ें ')) + names[item.level!]}
          close={() => set(undefined)}
        >
          <Form
            submit={async (d) => {
              const capacity = d.get('capacity');
              await save('/locations', {
                ...item,
                name: d.get('name'),
                state: d.get('state'),
                layout: d.get('layout'),
                capacity: capacity ? Number(capacity) : null,
                department: item.department ?? Number(d.get('department')),
              });
              set(undefined);
            }}
          >
            <Field label={t('Name', 'नाम')}>
              <input name="name" required defaultValue={item.name} />
            </Field>
            {!item.department && (
              <Field label={t('Department', 'विभाग')}>
                <Select name="department" required items={choices('Department')} />
              </Field>
            )}
            <Field label={t('Layout / area', 'विन्यास / क्षेत्र')}>
              <input name="layout" defaultValue={item.layout} />
            </Field>
            {item.level === 3 && (
              <Field label={t('Approximate file capacity', 'अनुमानित फ़ाइल क्षमता')}>
                <input
                  name="capacity"
                  type="number"
                  min={1}
                  max={1000000}
                  defaultValue={item.capacity ?? ''}
                  placeholder={t('Unknown', 'अज्ञात')}
                />
              </Field>
            )}
            <Field label={t('Status', 'स्थिति')}>
              <Select
                name="state"
                items={['Active', 'Restricted', 'Maintenance', 'Inactive', 'Decommissioned'].map(
                  (x) => [x, x],
                )}
                defaultValue={item.state ?? 'Active'}
              />
            </Field>
          </Form>
        </Modal>
      )}
    </div>
  );
}
function Receipts() {
  const { params, change, url } = useParamsState(),
    { can } = useApp();
  const q = useRead<Page<Receipt>>('/receipts' + url),
    employees = useRead<{ id: number; name: string; state: string }[]>('/employees');
  const [item, set] = useState<Receipt | null | undefined>(params.has('issue') ? null : undefined);
  const close = () => {
    set(undefined);
    change({ issue: '' });
  };
  return (
    <div className="stack">
      <div className="spread">
        <label className="row">
          <input
            type="checkbox"
            checked={params.has('open')}
            onChange={(e) => change({ open: e.target.checked ? 'true' : '' })}
          />
          {t('Outstanding only', 'केवल लंबित')}
        </label>
        {can('issue.issue') && (
          <Button onClick={() => set(null)}>
            <Plus />
            {t('Issue files', 'फ़ाइल जारी करें')}
          </Button>
        )}
      </div>
      <Load query={q}>
        {(p) => (
          <DataTable
            page={p}
            rows={p.items}
            columns={[
              [
                t('Receipt', 'रसीद'),
                (x) => (
                  <>
                    #{x.id}
                    <small>{fmt(x.at)}</small>
                  </>
                ),
              ],
              [
                t('Borrower', 'प्राप्तकर्ता'),
                (x) => employees.data?.find((e) => e.id === x.employeeId)?.name,
              ],
              [t('Purpose', 'उद्देश्य'), (x) => x.purpose],
              [t('Due', 'नियत तिथि'), (x) => x.due],
              [t('Status', 'स्थिति'), (x) => <Badge value={x.state} />],
              [
                t('Files', 'फ़ाइलें'),
                (x) =>
                  x.lines.map((l) => (
                    <small key={l.entryId}>
                      {l.number} {l.returned ? '✓ ' + l.condition : ''}
                    </small>
                  )),
              ],
              [
                '',
                (x) =>
                  can('issue.return') &&
                  x.state !== 'Returned' && (
                    <Button variant="outline" onClick={() => set(x)}>
                      {t('Return', 'वापसी')}
                    </Button>
                  ),
              ],
            ]}
          />
        )}
      </Load>
      {item === null && (
        <Modal title={t('Issue files', 'फ़ाइल जारी करें')} close={close}>
          <Form
            confirmText={t('Issue these files?', 'फ़ाइल जारी करें?')}
            submit={async (d) => {
              await save('/receipts', {
                ...Object.fromEntries(d),
                employeeId: Number(d.get('employeeId')),
                records: String(d.get('records')).split(',').map(Number),
              });
              close();
            }}
          >
            <Link to="/search">{t('Select files in the register', 'रजिस्टर से फ़ाइल चुनें')}</Link>
            <Field label={t('Record IDs', 'अभिलेख आईडी')}>
              <input required name="records" defaultValue={params.get('issue') ?? ''} />
            </Field>
            <Field label={t('Borrower', 'प्राप्तकर्ता')}>
              <Select
                name="employeeId"
                required
                items={
                  employees.data?.filter((e) => e.state === 'Active').map((e) => [e.id, e.name]) ??
                  []
                }
              />
            </Field>
            <Field label={t('Due date', 'नियत तिथि')}>
              <input type="date" name="due" required />
            </Field>
            <Field label={t('Purpose', 'उद्देश्य')}>
              <input required name="purpose" />
            </Field>
          </Form>
        </Modal>
      )}
      {item && (
        <Modal title={'#' + item.id} close={close}>
          <Form
            action={t('Return selected', 'चयनित वापस लें')}
            submit={async (d) => {
              await save('/receipts/' + item.id + '/return', {
                version: item.version,
                records: d.getAll('records').map(Number),
                condition: d.get('condition'),
              });
              close();
            }}
          >
            {item.lines
              .filter((l) => !l.returned)
              .map((l) => (
                <label className="row" key={l.entryId}>
                  <input name="records" type="checkbox" value={l.entryId} />
                  {l.number}
                </label>
              ))}
            <Field label={t('Condition and notes', 'दशा और टिप्पणी')}>
              <input required name="condition" />
            </Field>
          </Form>
        </Modal>
      )}
    </div>
  );
}
function Custody() {
  const { url } = useParamsState(),
    { choices, label } = useApp(),
    q = useRead<Page<Lot>>('/custody' + url),
    [item, set] = useState<Lot | null | undefined>();
  const action = !item
    ? 'Intake'
    : item.actual == null
      ? 'Reconcile'
      : item.returned < item.actual
        ? 'Return'
        : 'Sign';
  return (
    <div className="stack">
      <div className="row end">
        <Button onClick={() => set(null)}>
          <Plus />
          {t('Intake', 'प्राप्ति')}
        </Button>
      </div>
      <Load query={q}>
        {(p) => (
          <DataTable
            rows={p.items}
            page={p}
            columns={[
              [t('Reference', 'संदर्भ'), (l) => l.reference],
              [t('Department', 'विभाग'), (l) => label(l.department)],
              [t('Expected', 'अपेक्षित'), (l) => l.expected],
              [t('Actual', 'वास्तविक'), (l) => l.actual ?? '—'],
              [t('Returned', 'वापसी'), (l) => l.returned],
              [
                '',
                (l) => (
                  <Button variant="outline" onClick={() => set(l)}>
                    {l.signed ? t('Signed', 'हस्ताक्षरित') : t('Manage', 'प्रबंधन')}
                  </Button>
                ),
              ],
            ]}
          />
        )}
      </Load>
      {item !== undefined && (
        <Modal title={item?.reference ?? action} close={() => set(undefined)}>
          <div className="stack">
            {!item?.signed && (
              <Form
                action={action}
                confirmText={t('Confirm this custody entry?', 'अभिरक्षा प्रविष्टि की पुष्टि करें?')}
                submit={async (d) => {
                  if (!item)
                    await save('/custody', {
                      reference: d.get('reference'),
                      expected: Number(d.get('count')),
                      department: Number(d.get('department')),
                    });
                  else
                    await save(
                      '/custody/' + item.id,
                      {
                        version: item.version,
                        action,
                        count: Number(d.get('count')),
                        note: d.get('note'),
                      },
                      'PUT',
                    );
                  set(undefined);
                }}
              >
                {!item && (
                  <>
                    <Field label={t('Reference', 'संदर्भ')}>
                      <input required name="reference" />
                    </Field>
                    <Field label={t('Department', 'विभाग')}>
                      <Select items={choices('Department')} name="department" />
                    </Field>
                  </>
                )}
                {action !== 'Sign' && (
                  <Field label={t('Count', 'संख्या')}>
                    <input
                      required
                      name="count"
                      type="number"
                      min={action === 'Reconcile' ? 0 : 1}
                    />
                  </Field>
                )}
                {item && (
                  <Field label={t('Reason / sign-off', 'कारण / हस्ताक्षर')}>
                    <input name="note" required={action === 'Sign'} />
                  </Field>
                )}
              </Form>
            )}
            {item && <History area="Custody" id={item.id} />}
          </div>
        </Modal>
      )}
    </div>
  );
}
function Movements() {
  const { url } = useParamsState(),
    q = useRead<Page<React.ComponentProps<typeof Timeline>['events'][number] & { target: number }>>(
      '/movements' + url,
    );
  return (
    <Load query={q}>
      {(p) => (
        <DataTable
          rows={p.items}
          page={p}
          columns={[
            [t('Date', 'तिथि'), (x) => fmt(x.at)],
            [t('Actor', 'कर्ता'), (x) => x.actor],
            [t('Action', 'कार्य'), (x) => x.action],
            [t('Details', 'विवरण'), (x) => <Link to={'/records/' + x.target}>{x.note}</Link>],
          ]}
        />
      )}
    </Load>
  );
}
export default function Physical() {
  const { params, set } = useParamsState(),
    { can } = useApp();
  const options: [string, string, string, React.ReactNode][] = [
    ['locations', t('Locations', 'स्थान'), 'locations.view', <LocationsPage />],
    ['receipts', t('Issue & return', 'निर्गम और वापसी'), 'issue.view', <Receipts />],
    ['movements', t('Movements', 'आवागमन'), 'issue.view', <Movements />],
    ['custody', t('Custody', 'अभिरक्षा'), 'custody.manage', <Custody />],
  ];
  const tabs = options.filter((x) => can(x[2])),
    tab = tabs.find((x) => x[0] === params.get('tab')) ?? tabs[0];
  return (
    <>
      <Header title={t('Record room', 'अभिलेख कक्ष')} />
      <div className="tabs">
        {tabs.map(([k, name]) => (
          <button
            className={tab?.[0] === k ? 'active' : ''}
            aria-pressed={tab?.[0] === k}
            key={k}
            onClick={() => set({ tab: k })}
          >
            {name}
          </button>
        ))}
      </div>
      {tab?.[3]}
    </>
  );
}
