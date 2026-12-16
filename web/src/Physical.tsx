import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import {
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
};
export type Locations = { place: Place; count: number }[];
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
function LocationsPage() {
  const { can, choices, label } = useApp(),
    q = useRead<Locations>('/locations'),
    [item, set] = useState<Partial<Place>>();
  const names = [
    t('Room', 'कक्ष'),
    t('Section', 'अनुभाग'),
    t('Almirah', 'अलमारी'),
    t('Shelf', 'शेल्फ'),
  ];
  return (
    <div className="stack">
      {can('locations.manage') && (
        <div className="row end">
          <Button onClick={() => set({ level: 0 })}>
            <Plus />
            {names[0]}
          </Button>
        </div>
      )}
      <Load query={q}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={[
              [
                t('Location', 'स्थान'),
                (r) => (
                  <>
                    <b>{path(rows, r.place)}</b>
                    <small>
                      {names[r.place.level]} · {label(r.place.department)}
                    </small>
                  </>
                ),
              ],
              [t('Layout', 'विन्यास'), (r) => r.place.layout],
              [t('Status', 'स्थिति'), (r) => r.place.state],
              [
                t('Occupancy', 'फ़ाइलें'),
                (r) =>
                  r.place.level === 3 ? (
                    <Link to={'/search?shelf=' + r.place.id}>{r.count}</Link>
                  ) : (
                    '—'
                  ),
              ],
              [
                '',
                ({ place: p }) =>
                  can('locations.manage') && (
                    <div className="row">
                      <Button variant="outline" onClick={() => set(p)}>
                        {t('Edit', 'संपादन')}
                      </Button>
                      {p.level < 3 && p.state === 'Active' && (
                        <Button
                          variant="soft"
                          onClick={() =>
                            set({ level: p.level + 1, parent: p.id, department: p.department })
                          }
                        >
                          <Plus />
                          {names[p.level + 1]}
                        </Button>
                      )}
                    </div>
                  ),
              ],
            ]}
          />
        )}
      </Load>
      {item && (
        <Modal title={names[item.level!]} close={() => set(undefined)}>
          <Form
            submit={async (d) => {
              await save('/locations', {
                ...item,
                ...Object.fromEntries(d),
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
                <Select name="department" items={choices('Department')} />
              </Field>
            )}
            <Field label={t('Layout / area', 'विन्यास / क्षेत्र')}>
              <input name="layout" defaultValue={item.layout} />
            </Field>
            <Field label={t('Status', 'स्थिति')}>
              <Select
                name="state"
                items={['Active', 'Restricted', 'Maintenance', 'Inactive', 'Decommissioned'].map(
                  (x) => [x, x],
                )}
                defaultValue={item.state}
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
          <button className={tab[0] === k ? 'active' : ''} key={k} onClick={() => set({ tab: k })}>
            {name}
          </button>
        ))}
      </div>
      {tab?.[3]}
    </>
  );
}
