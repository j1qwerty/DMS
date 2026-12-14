import Activities from './Activities';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Plus, ShieldCheck, Copy } from 'lucide-react';
import { toast } from 'sonner';
import {
  Button,
  DataTable,
  Field,
  Form,
  Header,
  Load,
  Modal,
  Select,
  Switch,
  ErrorBox,
  message,
  Tip,
  save,
  t,
  useApp,
  useParamsState,
  useRead,
  type Master,
  type Page,
  type Choice,
} from '../core';

type Role = {
  id: number;
  name: string;
  active: boolean;
  builtIn: string | null;
  version: number;
  grants: string[];
};
type Account = {
  id: number;
  name: string;
  login: string;
  department: number | null;
  role: string;
  roleId: number;
  active: boolean;
  locked: boolean;
  version: number;
  first: boolean;
  until: string | null;
};
type Matrix = { roles: Role[]; permissions: string[] };
const reason = () => (
  <Field label={t('Reason', 'कारण')}>
    <input required name="reason" />
  </Field>
);
const password = () => (
  <Field label={t('Temporary password', 'अस्थायी पासवर्ड')}>
    <input required name="password" autoComplete="new-password" type="password" />
  </Field>
);
const add = (fn: () => void) => (
  <Button onClick={fn}>
    <Plus />
    {t('Add', 'जोड़ें')}
  </Button>
);
const active = (v = true) => (
  <label className="row">
    <input type="checkbox" name="active" defaultChecked={v} />
    {t('Active', 'सक्रिय')}
  </label>
);
export default function Admin() {
  const { can, flags } = useApp();
  const items: [string, string, string, React.ReactNode][] = [
    ['users', t('Users', 'उपयोगकर्ता'), 'users.view', <Users />],
    ['roles', t('Roles & permissions', 'भूमिकाएँ और अनुमतियाँ'), 'roles.manage', <Roles />],
    ['masters', t('Masters', 'मास्टर'), 'masters.manage', <Masters />],
    ['templates', t('Templates', 'टेम्पलेट'), 'templates.manage', <Templates />],
    ['import', t('Bulk import', 'सामूहिक आयात'), 'records.import', <Import />],
    ['audit', t('Audit log', 'ऑडिट'), 'audit.view', <Activities embedded />],
    ['settings', t('Settings', 'सेटिंग'), 'settings.manage', <Settings />],
  ];
  if (flags.physical)
    items.push(['employees', t('Employees', 'कर्मचारी'), 'employees.manage', <Employees />]);
  const visible = items.filter((x) => can(x[2])),
    path = useLocation().pathname.split('/')[2],
    current = path ? visible.find((i) => i[0] === path) : visible[0];
  return (
    <>
      <Header title={t('Administration', 'प्रशासन')} />
      <div className="tabs">
        {visible.map(([k, name]) => (
          <Link key={k} className={current?.[0] === k ? 'active' : ''} to={'/admin/' + k}>
            {name}
          </Link>
        ))}
      </div>
      {current?.[3] ?? t('Permission denied', 'अनुमति नहीं')}
    </>
  );
}
function Search() {
  const { params, change } = useParamsState();
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        change({ q: String(new FormData(e.currentTarget).get('q')) });
      }}
    >
      <input name="q" aria-label={t('Search', 'खोजें')} defaultValue={params.get('q') ?? ''} />
      <Button variant="outline" type="submit">
        {t('Search', 'खोजें')}
      </Button>
    </form>
  );
}
function Users() {
  const { can, label, choices, user } = useApp(),
    { url } = useParamsState(),
    q = useRead<Page<Account>>('/users' + url),
    roles = useRead<Matrix>('/roles');
  const [edit, set] = useState<Account | null | undefined>(),
    [op, action] = useState(''),
    [role, select] = useState(0);
  const open = (u: Account | null, key = '') => {
    set(u);
    action(key);
    select(u?.roleId ?? 0);
  };
  const close = () => set(undefined);
  return (
    <div className="stack">
      <div className="spread">
        <Search />
        {can('users.manage') && add(() => open(null))}
      </div>
      <Load query={q}>
        {(p) => (
          <DataTable
            rows={p.items}
            page={p}
            columns={[
              [
                t('Name', 'नाम'),
                (x) => (
                  <>
                    <b>{x.name}</b>
                    <small>{x.login}</small>
                  </>
                ),
              ],
              [t('Role', 'भूमिका'), (x) => x.role],
              [
                t('Department', 'विभाग'),
                (x) => (x.department ? label(x.department) : t('All', 'सभी')),
              ],
              [
                t('Access', 'पहुँच'),
                (x) =>
                  x.locked || (x.until && Date.parse(x.until) > Date.now())
                    ? t('Locked', 'लॉक')
                    : !x.active
                      ? t('Inactive', 'निष्क्रिय')
                      : x.first
                        ? t('First login', 'पहला लॉगिन')
                        : t('Active', 'सक्रिय'),
              ],
              [
                t('Actions', 'कार्य'),
                (x) => (
                  <div className="row">
                    <Button variant="outline" onClick={() => open(x)}>
                      {t('Details', 'विवरण')}
                    </Button>
                    {user.id !== x.id && can('users.lock') && (
                      <Button
                        variant="ghost"
                        onClick={() => open(x, x.locked || x.until ? 'unlock' : 'lock')}
                      >
                        {x.locked || x.until ? t('Unlock', 'अनलॉक') : t('Lock', 'लॉक')}
                      </Button>
                    )}
                    {user.id !== x.id && can('users.reset') && (
                      <Button variant="ghost" onClick={() => open(x, 'reset')}>
                        {t('Reset', 'रीसेट')}
                      </Button>
                    )}
                  </div>
                ),
              ],
            ]}
          />
        )}
      </Load>
      {edit !== undefined && (
        <Modal title={op || edit?.name || t('New user', 'नया उपयोगकर्ता')} close={close}>
          <Load query={roles}>
            {(matrix) => (
              <Form
                disabled={!op && (!can('users.manage') || edit?.id === user.id)}
                confirmText={t('Apply account changes?', 'बदलाव लागू करें?')}
                submit={async (d) => {
                  const body = {
                    ...Object.fromEntries(d),
                    id: edit?.id ?? 0,
                    version: edit?.version ?? 0,
                    active: d.has('active'),
                    department: Number(d.get('department')) || null,
                    roleId: role,
                  };
                  await save(op ? '/users/' + edit!.id + '/' + op : '/users', body);
                  close();
                }}
              >
                {!op && (
                  <>
                    <Field label={t('Name', 'नाम')}>
                      <input required name="name" defaultValue={edit?.name} />
                    </Field>
                    <Field label={t('Username', 'उपयोगकर्ता नाम')}>
                      <input readOnly={!!edit} required name="login" defaultValue={edit?.login} />
                    </Field>
                    <Field label={t('Role', 'भूमिका')}>
                      <Select
                        required
                        placeholder="—"
                        items={matrix.roles.filter((r) => r.active).map((r) => [r.id, r.name])}
                        value={role || ''}
                        onChange={(e) => select(+e.target.value)}
                      />
                    </Field>
                    <Field label={t('Department scope', 'विभाग सीमा')}>
                      <Select
                        name="department"
                        placeholder={
                          user.department ? undefined : t('All departments', 'सभी विभाग')
                        }
                        items={choices('Department')}
                        defaultValue={edit?.department ?? user.department ?? ''}
                      />
                    </Field>
                    {active(edit?.active)}
                    <details>
                      <summary>{t('Effective grants', 'प्रभावी अनुमतियाँ')}</summary>
                      {matrix.roles.find((r) => r.id === role)?.grants.join(' · ')}
                    </details>
                  </>
                )}
                {(!edit || op === 'reset') && password()}
                {edit && reason()}
              </Form>
            )}
          </Load>
        </Modal>
      )}
    </div>
  );
}
function Roles() {
  const q = useRead<Matrix>('/roles'),
    [role, set] = useState<Role>(),
    [query, filter] = useState('');
  const fresh = { id: 0, name: '', version: 0, builtIn: null, active: true, grants: [] };
  return (
    <Load query={q}>
      {(m) => (
        <div className="stack">
          <div className="row end">{add(() => set(fresh))}</div>
          <DataTable
            rows={m.roles}
            columns={[
              [t('Role', 'भूमिका'), (r) => <b>{r.name}</b>],
              [t('Grants', 'अनुमतियाँ'), (r) => r.grants.length],
              [t('Active', 'सक्रिय'), (r) => (r.active ? '✓' : '—')],
              [
                t('Actions', 'कार्य'),
                (r) => (
                  <div className="row">
                    <Button
                      variant="outline"
                      disabled={r.builtIn === 'root'}
                      onClick={() => set(r)}
                    >
                      <ShieldCheck />
                      {t('Edit', 'संपादित करें')}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() =>
                        set({
                          ...fresh,
                          grants: r.grants.filter(
                            (c) => !['settings.manage', 'roles.manage'].includes(c),
                          ),
                        })
                      }
                    >
                      <Copy />
                      {t('Clone', 'प्रतिलिपि')}
                    </Button>
                  </div>
                ),
              ],
            ]}
          />
          {role && (
            <Modal wide title={t('Permission matrix', 'अनुमति तालिका')} close={() => set(undefined)}>
              <Form
                confirmText={t(
                  'Update access and revoke existing sessions?',
                  'पहुँच बदलें और सत्र समाप्त करें?',
                )}
                submit={async (d) => {
                  await save('/roles', {
                    ...role,
                    name: d.get('name'),
                    active: role.builtIn ? true : d.has('active'),
                  });
                  set(undefined);
                }}
              >
                <Field label={t('Role name', 'भूमिका नाम')}>
                  <input name="name" required readOnly={!!role.builtIn} defaultValue={role.name} />
                </Field>
                {!role.builtIn && active(role.active)}
                <input
                  aria-label={t('Filter permissions', 'अनुमति खोजें')}
                  placeholder={t('Filter permissions', 'अनुमति खोजें')}
                  value={query}
                  onChange={(e) => filter(e.target.value)}
                />
                <div className="grid2">
                  {Object.entries(
                    Object.groupBy(
                      m.permissions.filter(
                        (p) =>
                          !['roles.manage', 'settings.manage'].includes(p) && p.includes(query),
                      ),
                      (p) => p.split('.')[0],
                    ),
                  ).map(([group, permissions]) => (
                    <fieldset key={group}>
                      <legend>
                        <b>{group}</b>
                      </legend>
                      {permissions?.map((p) => (
                        <label key={p} className="row">
                          <input
                            type="checkbox"
                            checked={role.grants.includes(p)}
                            onChange={(e) =>
                              set({
                                ...role,
                                grants: e.target.checked
                                  ? [...role.grants, p]
                                  : role.grants.filter((g) => g !== p),
                              })
                            }
                          />
                          {p}
                        </label>
                      ))}
                    </fieldset>
                  ))}
                </div>
              </Form>
            </Modal>
          )}
        </div>
      )}
    </Load>
  );
}
function Masters() {
  const { catalog } = useApp(),
    [group, select] = useState('Department'),
    [edit, set] = useState<Master | null | undefined>();
  const groups = ['Department', 'Institution', 'Affiliation', 'Kind', 'Size', 'Status'];
  return (
    <div className="stack">
      <div className="spread">
        <Select
          aria-label={t('Master', 'मास्टर')}
          items={groups.map((k) => [k, k])}
          value={group}
          onChange={(e) => select(e.target.value)}
        />
        {!['Size', 'Status'].includes(group) && add(() => set(null))}
      </div>
      <DataTable
        rows={catalog.masters.filter((m) => m.group === group)}
        columns={[
          [t('Code', 'कोड'), (r) => r.code],
          ['English', (r) => r.en],
          ['हिन्दी', (r) => r.hi],
          [t('Order', 'क्रम'), (r) => r.sort],
          [t('Active', 'सक्रिय'), (r) => (r.active ? '✓' : '—')],
          [
            '',
            (r) => (
              <Button variant="outline" onClick={() => set(r)}>
                {t('Edit', 'संपादित करें')}
              </Button>
            ),
          ],
        ]}
      />
      {edit !== undefined && (
        <Modal title={group} close={() => set(undefined)}>
          <Form
            submit={async (d) => {
              await save('/masters', {
                ...edit,
                ...Object.fromEntries(d),
                group,
                sort: Number(d.get('sort')),
                active: d.has('active'),
              });
              set(undefined);
            }}
          >
            {(['code', 'en', 'hi', 'sort'] as const).map((k) => (
              <Field key={k} label={k}>
                <input
                  required
                  name={k}
                  type={k === 'sort' ? 'number' : 'text'}
                  readOnly={!!edit && k === 'code'}
                  defaultValue={edit?.[k] ?? (k === 'sort' ? 0 : '')}
                />
              </Field>
            ))}
            <Field label={t('Color', 'रंग')}>
              <Select
                name="color"
                items={['neutral', 'success', 'warning', 'danger', 'primary'].map((x) => [x, x])}
                defaultValue={edit?.color}
              />
            </Field>
            {active(edit?.active)}
          </Form>
        </Modal>
      )}
    </div>
  );
}
function Templates() {
  const { catalog, label, choices } = useApp(),
    [key, set] = useState<number>();
  const item = catalog.templates.find((x) => x.id === key);
  const sample = [
    { key: 'subject', en: 'Subject', hi: 'विषय', type: 'text', required: true, max: 300 },
    { key: 'year', en: 'Year', hi: 'वर्ष', type: 'number', min: 1000, max: 9999 },
  ];
  return (
    <div className="stack">
      <div className="row end">{add(() => set(0))}</div>
      <DataTable
        rows={catalog.templates}
        columns={[
          [t('Record type', 'अभिलेख प्रकार'), (x) => label(x.kind)],
          [t('Affiliation', 'संबद्धता'), (x) => label(x.affiliation)],
          [t('Revision', 'संस्करण'), (x) => x.revision],
          [
            '',
            (x) =>
              x.active ? (
                <Button variant="outline" onClick={() => set(x.id)}>
                  {t('New version', 'नया संस्करण')}
                </Button>
              ) : (
                t('Retained', 'संरक्षित')
              ),
          ],
        ]}
      />
      {key !== undefined && (
        <Modal wide title={t('Metadata template', 'मेटाडेटा टेम्पलेट')} close={() => set(undefined)}>
          <Form
            submit={async (d) => {
              await save('/templates', {
                kind: Number(d.get('kind')),
                affiliation: Number(d.get('affiliation')) || null,
                fields: JSON.parse(String(d.get('schema'))),
                previous: item?.id ?? null,
              });
              set(undefined);
            }}
          >
            <Field label={t('Record type', 'अभिलेख प्रकार')}>
              <Select name="kind" items={choices('Kind')} defaultValue={item?.kind} />
            </Field>
            <Field label={t('Affiliation', 'संबद्धता')}>
              <Select
                name="affiliation"
                items={choices('Affiliation')}
                placeholder={t('Any', 'सभी')}
                defaultValue={item?.affiliation ?? ''}
              />
            </Field>
            <div className="row">
              JSON
              <Tip>
                {t('Field types', 'प्रकार')} · text, number, date, boolean, dropdown, multiselect.
                options = [&#123;"code":"a","en":"A","hi":"ए"&#125;]. min, max, pattern, help,
                helpHi, error, errorHi.
              </Tip>
            </div>
            <textarea
              aria-label="JSON"
              rows={15}
              className="font-mono"
              name="schema"
              defaultValue={JSON.stringify(item ? JSON.parse(item.schema) : sample, null, 2)}
            />
          </Form>
        </Modal>
      )}
    </div>
  );
}
type Values = Record<string, string | boolean | number>;
function Settings() {
  const q = useRead<Values>('/settings');
  const groups = [
    ['Security', 'minLength', 'complex', 'expiryDays', 'history', 'failLimit', 'lockMinutes'],
    ['Session', 'jwtMinutes', 'idleMinutes', 'sessionHours'],
    ['Record number', 'prefix'],
    ['Capture & storage', 'types', 'maxBytes', 'folder', 'ocr', 'engine'],
    ['Workflow', 'reopen', 'retentionDays'],
    ['Integration', 'mode', 'destination', 'timeout', 'attempts'],
    ['Visibility', 'maps', 'physical', 'barcode', 'delivery'],
    ['Interface & operations', 'language', 'reportRows', 'backupHour'],
  ];
  const opts: Record<string, string[]> = {
    mode: ['Manual', 'File Export', 'REST API', 'SFTP'],
    language: ['en', 'hi'],
    ocr: ['eng', 'hin', 'eng+hin'],
    engine: ['Tesseract', 'PaddleOCR'],
  };
  const labels: Record<string, string> = {
    complex: t('Require mixed characters in passwords', 'पासवर्ड में अलग-अलग प्रकार के अक्षर आवश्यक'),
    reopen: t('Allow reopening reviewed records', 'समीक्षित अभिलेख फिर खोलें'),
    maps: t('A0 map attachments', 'A0 मानचित्र संलग्नक'),
    physical: t('Physical record room', 'भौतिक अभिलेख कक्ष'),
    barcode: t('Barcode tools', 'बारकोड उपकरण'),
    delivery: t('e-Office uploads', 'ई-ऑफिस अपलोड'),
    retentionDays: t('Keep deleted documents (days)', 'हटाए गए दस्तावेज़ रखने के दिन'),
    minLength: 'Minimum password length',
    expiryDays: 'Password expiry (days)',
    history: 'Previous passwords to remember',
    failLimit: 'Failed sign-in limit',
    lockMinutes: 'Lock duration (minutes)',
    jwtMinutes: 'Access token lifetime (minutes)',
    idleMinutes: 'Idle timeout (minutes)',
    sessionHours: 'Maximum session (hours)',
    prefix: 'Number format',
    types: 'Allowed file extensions',
    maxBytes: 'Maximum file size (bytes)',
    folder: 'Storage folder',
    ocr: 'OCR languages',
    engine: 'Recognition engine',
    mode: 'Delivery method',
    destination: 'Destination profile',
    timeout: 'Timeout (seconds)',
    attempts: 'Maximum attempts',
    language: 'Default language',
    reportRows: 'Report row limit',
    backupHour: 'Backup hour (0–23)',
  };
  const [open, set] = useState<Values>();
  const [pending, busy] = useState(''),
    [error, fail] = useState('');
  async function toggle(data: Values, k: string, value: boolean) {
    if (
      pending ||
      !confirm(labels[k] + ' · ' + (value ? t('Turn on?', 'चालू करें?') : t('Turn off?', 'बंद करें?')))
    )
      return;
    busy(k);
    fail('');
    try {
      await save('/settings', { ...data, [k]: value }, 'PUT');
      await q.refetch();
      toast.success(t('Settings saved', 'सेटिंग सहेजी गई'));
    } catch (e) {
      fail(message(e));
    } finally {
      busy('');
    }
  }
  return (
    <Load query={q}>
      {(data) => (
        <div className="stack">
          <div className="spread">
            <p>
              {t(
                'Switches apply after confirmation. Use Edit settings to change values.',
                'पुष्टि के बाद स्विच लागू होंगे। अन्य मान बदलने के लिए सेटिंग बदलें।',
              )}
            </p>
            <Button disabled={!!pending} onClick={() => set(data)}>
              {t('Edit settings', 'सेटिंग बदलें')}
            </Button>
          </div>
          {error && (
            <ErrorBox
              error={error}
              retry={() => {
                fail('');
                void q.refetch();
              }}
            />
          )}
          <div className="grid2">
            {groups.map(([g, ...keys]) => (
              <section key={g} className="card stack">
                <h2>{g}</h2>
                {keys.map((k) => (
                  <div className="spread setting-line" key={k}>
                    <span>{labels[k]}</span>
                    {typeof data[k] === 'boolean' ? (
                      <Switch
                        label={labels[k]}
                        checked={Boolean(data[k])}
                        disabled={!!pending}
                        onChange={(v) => void toggle(data, k, v)}
                      />
                    ) : (
                      <b>{String(data[k]) || '—'}</b>
                    )}
                  </div>
                ))}
              </section>
            ))}
          </div>
          {open && (
            <Modal wide title={t('System settings', 'सिस्टम सेटिंग')} close={() => set(undefined)}>
              <Form
                confirmText={t('Apply these settings now?', 'अभी सेटिंग लागू करें?')}
                submit={async (d) => {
                  const body = { ...open };
                  for (const [, ...keys] of groups)
                    for (const k of keys)
                      if (typeof open[k] !== 'boolean')
                        body[k] = typeof open[k] === 'number' ? Number(d.get(k)) : String(d.get(k));
                  if (
                    Number(body.retentionDays) < Number(open.retentionDays) &&
                    !confirm(
                      t(
                        'Shortening retention can permanently remove documents already in Deleted. Continue?',
                        'अवधि घटाने से पहले हटाई गई फ़ाइलें स्थायी रूप से मिट सकती हैं। जारी रखें?',
                      ),
                    )
                  )
                    return;
                  await save('/settings', body, 'PUT');
                  set(undefined);
                  toast.success(t('Settings saved', 'सेटिंग सहेजी गई'));
                }}
              >
                {groups.map(([name, ...keys]) => {
                  const inputs = keys.filter((k) => typeof open[k] !== 'boolean');
                  return inputs.length ? (
                    <div key={name} className="stack">
                      <h3>{name}</h3>
                      <div className="grid2">
                        {inputs.map((k) => (
                          <Field key={k} label={labels[k]}>
                            {opts[k] ? (
                              <Select
                                name={k}
                                defaultValue={String(open[k])}
                                items={opts[k].map((v) => [v, v])}
                              />
                            ) : (
                              <input
                                type={typeof open[k] === 'number' ? 'number' : 'text'}
                                name={k}
                                required={k !== 'destination'}
                                min={k === 'retentionDays' ? 1 : undefined}
                                max={k === 'retentionDays' ? 3650 : undefined}
                                defaultValue={String(open[k])}
                              />
                            )}
                            {k === 'retentionDays' && (
                              <small>
                                {t(
                                  '1–3650 days from deletion. Applies to documents already in Deleted.',
                                  'हटाने की तारीख से 1–3650 दिन। पहले हटाए गए दस्तावेज़ों पर भी लागू।',
                                )}
                              </small>
                            )}
                          </Field>
                        ))}
                      </div>
                    </div>
                  ) : null;
                })}
              </Form>
            </Modal>
          )}
        </div>
      )}
    </Load>
  );
}
function Import() {
  const { choices, flags } = useApp();
  const [text, set] = useState(() =>
    JSON.stringify(
      [
        {
          request: crypto.randomUUID(),
          title: '',
          department: choices('Department')[0]?.[0],
          institution: choices('Institution')[0]?.[0],
          kind: choices('Kind')[0]?.[0],
          affiliation: choices('Affiliation')[0]?.[0],
          size: choices('Size').find((x) => x[1] === 'A4')?.[0],
          legacy: '',
          ...(flags.barcode ? { label: '' } : {}),
          fields: {},
        },
      ],
      null,
      2,
    ),
  );
  const [check, result] = useState<{ digest: string; errors: { row: number; error: string }[] }>();
  const commit = check && check.errors.length === 0;
  return (
    <section className="card stack">
      <h2>{t('Import JSON records', 'JSON अभिलेख आयात')}</h2>
      <p>
        {t(
          'Up to 500 rows. Use one stable request UUID per row. Reference master IDs from the list below.',
          'प्रति पंक्ति एक स्थायी UUID दें। अधिकतम 500 पंक्तियाँ। नीचे दी गई मास्टर आईडी का उपयोग करें।',
        )}
      </p>
      <details>
        <summary>{t('Master IDs', 'मास्टर आईडी')}</summary>
        {['Department', 'Institution', 'Affiliation', 'Kind', 'Size'].map((g) => (
          <p key={g}>
            {g} ·{' '}
            {choices(g)
              .map((x) => x.join(' = '))
              .join(', ')}
          </p>
        ))}
      </details>
      <Form
        action={commit ? t('Commit import', 'आयात करें') : t('Validate', 'जाँचें')}
        confirmText={commit ? t('Create these records?', 'ये अभिलेख बनाएँ?') : undefined}
        submit={async () => {
          const data = await save<{
            digest: string;
            errors: { row: number; error: string }[];
            result: unknown[];
          }>('/import', { rows: JSON.parse(text), digest: commit ? check.digest : null });
          result(data);
          if (commit)
            toast.success(String(data.result.length) + t(' records imported', ' अभिलेख आयात हुए'));
        }}
      >
        <textarea
          rows={16}
          aria-label="JSON"
          value={text}
          onChange={(e) => {
            set(e.target.value);
            result(undefined);
          }}
        />
        {check?.errors.map((e) => (
          <p key={e.row}>
            {e.row} · {e.error}
          </p>
        ))}
      </Form>
    </section>
  );
}
function Employees() {
  const { choices, label } = useApp(),
    q =
      useRead<{ id: number; version: number; name: string; department: number; state: string }[]>(
        '/employees',
      ),
    [id, set] = useState<number>();
  const entry = q.data?.find((e) => e.id === id);
  return (
    <div className="stack">
      {add(() => set(0))}
      <Load query={q}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={[
              [t('Name', 'नाम'), (e) => e.name],
              [t('Department', 'विभाग'), (e) => label(e.department)],
              [t('Status', 'स्थिति'), (e) => e.state],
              [
                '',
                (e) => (
                  <Button variant="outline" onClick={() => set(e.id)}>
                    {t('Edit', 'संपादित करें')}
                  </Button>
                ),
              ],
            ]}
          />
        )}
      </Load>
      {id !== undefined && (
        <Modal title={t('Employee', 'कर्मचारी')} close={() => set(undefined)}>
          <Form
            submit={async (d) => {
              await save('/employees', {
                ...entry,
                ...Object.fromEntries(d),
                department: Number(d.get('department')),
              });
              set(undefined);
            }}
          >
            <Field label={t('Name', 'नाम')}>
              <input name="name" required defaultValue={entry?.name} />
            </Field>
            <Field label={t('Department', 'विभाग')}>
              <Select
                items={choices('Department')}
                name="department"
                defaultValue={entry?.department}
              />
            </Field>
            <Field label={t('Status', 'स्थिति')}>
              <Select
                items={['Active', 'Inactive', 'Retired'].map((s) => [s, s] as Choice)}
                name="state"
                defaultValue={entry?.state}
              />
            </Field>
          </Form>
        </Modal>
      )}
    </div>
  );
}
