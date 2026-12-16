import Activities from './Activities';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Check,
  Copy,
  Database,
  FileCode2,
  FileUp,
  History,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search as SearchIcon,
  Settings as SettingsIcon,
  Shield,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Unlock,
  UserCheck,
  Users as UsersIcon,
  Workflow,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Badge,
  Button,
  DataTable,
  ErrorBox,
  Field,
  Form,
  Header,
  Load,
  Modal,
  Select,
  Switch,
  Tip,
  message,
  number,
  save,
  t,
  useApp,
  useParamsState,
  useRead,
  type Choice,
  type Master,
  type Page,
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
const add = (fn: () => void, labelText?: string) => (
  <Button onClick={fn}>
    <Plus size={16} />
    {labelText ?? t('Add', 'जोड़ें')}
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
  const items: [string, string, string, typeof UsersIcon, React.ReactNode][] = [
    ['users', t('Users', 'उपयोगकर्ता'), 'users.view', UsersIcon, <Users />],
    [
      'roles',
      t('Roles & permissions', 'भूमिकाएँ और अनुमतियाँ'),
      'roles.manage',
      ShieldCheck,
      <Roles />,
    ],
    ['masters', t('Masters', 'मास्टर'), 'masters.manage', Database, <Masters />],
    ['templates', t('Templates', 'टेम्पलेट'), 'templates.manage', FileCode2, <Templates />],
    ['import', t('Bulk import', 'सामूहिक आयात'), 'records.import', FileUp, <Import />],
    ['audit', t('Audit log', 'ऑडिट'), 'audit.view', History, <Activities embedded />],
    ['settings', t('Settings', 'सेटिंग'), 'settings.manage', SettingsIcon, <Settings />],
  ];
  if (flags.physical)
    items.push([
      'employees',
      t('Employees', 'कर्मचारी'),
      'employees.manage',
      UserCheck,
      <Employees />,
    ]);
  const visible = items.filter((x) => can(x[2])),
    path = useLocation().pathname.split('/')[2],
    current = path ? visible.find((i) => i[0] === path) : visible[0];
  return (
    <>
      <Header
        title={t('Administration', 'प्रशासन')}
        sub={t(
          'Manage staff accounts, roles, metadata catalogs, imports, and system configuration.',
          'कर्मचारी खाते, भूमिकाएँ, मास्टर सूचियाँ, आयात और सिस्टम सेटिंग प्रबंधित करें।',
        )}
      />
      <div className="tabs" role="tablist" aria-label={t('Administration tabs', 'प्रशासन टैब')}>
        {visible.map(([k, name, , Icon]) => (
          <Link
            key={k}
            role="tab"
            aria-selected={current?.[0] === k}
            aria-current={current?.[0] === k ? 'page' : undefined}
            className={current?.[0] === k ? 'active' : ''}
            to={'/admin/' + k}
          >
            <Icon size={15} />
            {name}
          </Link>
        ))}
      </div>
      {current?.[4] ?? t('Permission denied', 'अनुमति नहीं')}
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
      <div className="rr-search-box">
        <SearchIcon size={15} />
        <input
          name="q"
          aria-label={t('Search', 'खोजें')}
          placeholder={t('Search by name or username…', 'नाम या उपयोगकर्ता नाम खोजें…')}
          defaultValue={params.get('q') ?? ''}
        />
      </div>
      <Button variant="outline" type="submit">
        {t('Search', 'खोजें')}
      </Button>
      {params.get('q') && (
        <Button variant="ghost" onClick={() => change({ q: '' })}>
          {t('Clear', 'साफ करें')}
        </Button>
      )}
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
    [role, select] = useState(0),
    [showFilters, setShowFilters] = useState(true);
  const open = (u: Account | null, key = '') => {
    set(u);
    action(key);
    select(u?.roleId ?? 0);
  };
  const close = () => set(undefined);
  return (
    <div className="stack">
      <div className="card spread compact-card">
        <div className="row grow">
          {showFilters ? (
            <Search />
          ) : (
            <small>{t('Search bar hidden', 'खोज पट्टी छुपी हुई है')}</small>
          )}
        </div>
        <div className="row">
          <Button
            variant={showFilters ? 'soft' : 'outline'}
            aria-expanded={showFilters}
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal size={15} />
            {showFilters ? t('Hide filters', 'फ़िल्टर छुपाएँ') : t('Show filters', 'फ़िल्टर दिखाएँ')}
          </Button>
          {can('users.manage') && add(() => open(null), t('New user', 'नया उपयोगकर्ता'))}
        </div>
      </div>
      <Load query={q}>
        {(p) => {
          const lockedCount = p.items.filter(
            (x) => x.locked || (x.until && Date.parse(x.until) > Date.now()),
          ).length;
          const activeCount = p.items.filter((x) => x.active && !x.locked).length;
          return (
            <div className="stack">
              <div className="admin-mini-stats">
                <div className="card admin-mini-card pastel pastel-blue">
                  <small>{t('Total accounts', 'कुल खाते')}</small>
                  <strong>{number(p.total)}</strong>
                </div>
                <div className="card admin-mini-card pastel pastel-emerald">
                  <small>{t('Active on page', 'सक्रिय (इस पृष्ठ पर)')}</small>
                  <strong>{number(activeCount)}</strong>
                </div>
                <div className="card admin-mini-card pastel pastel-rose">
                  <small>{t('Locked on page', 'लॉक (इस पृष्ठ पर)')}</small>
                  <strong>{number(lockedCount)}</strong>
                </div>
              </div>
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
                  [t('Role', 'भूमिका'), (x) => <span className="badge neutral">{x.role}</span>],
                  [
                    t('Department', 'विभाग'),
                    (x) => (x.department ? label(x.department) : t('All departments', 'सभी विभाग')),
                  ],
                  [
                    t('Access', 'पहुँच'),
                    (x) => {
                      const isLocked = x.locked || (x.until && Date.parse(x.until) > Date.now());
                      if (isLocked)
                        return <span className="badge danger">{t('Locked', 'लॉक')}</span>;
                      if (!x.active)
                        return <span className="badge neutral">{t('Inactive', 'निष्क्रिय')}</span>;
                      if (x.first)
                        return (
                          <span className="badge warning">{t('First login', 'पहला लॉगिन')}</span>
                        );
                      return <span className="badge success">{t('Active', 'सक्रिय')}</span>;
                    },
                  ],
                  [
                    t('Actions', 'कार्य'),
                    (x) => (
                      <div className="row">
                        <Button variant="outline" onClick={() => open(x)}>
                          <Pencil size={14} />
                          {t('Edit', 'संपादित')}
                        </Button>
                        {user.id !== x.id && can('users.lock') && (
                          <Button
                            variant="ghost"
                            onClick={() => open(x, x.locked || x.until ? 'unlock' : 'lock')}
                          >
                            {x.locked || x.until ? <Unlock size={14} /> : <Lock size={14} />}
                            {x.locked || x.until ? t('Unlock', 'अनलॉक') : t('Lock', 'लॉक')}
                          </Button>
                        )}
                        {user.id !== x.id && can('users.reset') && (
                          <Button variant="ghost" onClick={() => open(x, 'reset')}>
                            <KeyRound size={14} />
                            {t('Reset', 'रीसेट')}
                          </Button>
                        )}
                      </div>
                    ),
                  ],
                ]}
              />
            </div>
          );
        }}
      </Load>
      {edit !== undefined && (
        <Modal
          title={
            op === 'lock'
              ? t('Lock account · ', 'खाता लॉक · ') + edit?.name
              : op === 'unlock'
                ? t('Unlock account · ', 'खाता अनलॉक · ') + edit?.name
                : op === 'reset'
                  ? t('Reset password · ', 'पासवर्ड रीसेट · ') + edit?.name
                  : edit?.name || t('New user', 'नया उपयोगकर्ता')
          }
          close={close}
        >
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
                  toast.success(t('Account updated', 'खाता अपडेट किया गया'));
                  close();
                }}
              >
                {!op && (
                  <>
                    <div className="grid2">
                      <Field label={t('Name', 'नाम')}>
                        <input required name="name" defaultValue={edit?.name} />
                      </Field>
                      <Field label={t('Username', 'उपयोगकर्ता नाम')}>
                        <input readOnly={!!edit} required name="login" defaultValue={edit?.login} />
                      </Field>
                    </div>
                    <div className="grid2">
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
                    </div>
                    {active(edit?.active)}
                    <details className="admin-grants-preview">
                      <summary>
                        {t('Effective grants', 'प्रभावी अनुमतियाँ')} (
                        {matrix.roles.find((r) => r.id === role)?.grants.length ?? 0})
                      </summary>
                      <div className="row" style={{ marginTop: 8 }}>
                        {(matrix.roles.find((r) => r.id === role)?.grants ?? []).map((g) => (
                          <code key={g} className="rr-code">
                            {g}
                          </code>
                        ))}
                      </div>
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
      {(m) => {
        const assignable = m.permissions.filter(
          (p) => !['roles.manage', 'settings.manage'].includes(p),
        );
        const filtered = assignable.filter((p) =>
          p.toLowerCase().includes(query.trim().toLowerCase()),
        );
        const grouped = Object.entries(Object.groupBy(filtered, (p) => p.split('.')[0]));
        return (
          <div className="stack">
            <div className="card spread">
              <div>
                <h2>{t('Role access matrix', 'भूमिका पहुँच तालिका')}</h2>
                <small>
                  {t(
                    'Editing or cloning a role defines exact permissions across modules.',
                    'भूमिका संपादित या क्लोन करके प्रत्येक मॉड्यूल की सटीक अनुमतियाँ तय करें।',
                  )}
                </small>
              </div>
              {add(() => set(fresh), t('New role', 'नई भूमिका'))}
            </div>
            <DataTable
              rows={m.roles}
              columns={[
                [
                  t('Role', 'भूमिका'),
                  (r) => (
                    <div className="row">
                      <b>{r.name}</b>
                      {r.builtIn && <span className="badge neutral">{t('Built-in', 'अंतर्निहित')}</span>}
                    </div>
                  ),
                ],
                [
                  t('Permissions coverage', 'अनुमति कवरेज'),
                  (r) => {
                    const total = Math.max(m.permissions.length, 1);
                    const pct = Math.min(100, Math.round((r.grants.length / total) * 100));
                    return (
                      <div className="admin-role-meter">
                        <div className="spread">
                          <small>
                            <strong>{number(r.grants.length)}</strong> / {number(total)}
                          </small>
                          <small>{pct}%</small>
                        </div>
                        <progress value={r.grants.length} max={total} />
                      </div>
                    );
                  },
                  { sortValue: (r) => r.grants.length },
                ],
                [
                  t('Status', 'स्थिति'),
                  (r) => (
                    <span className={'badge ' + (r.active ? 'success' : 'neutral')}>
                      {r.active ? t('Active', 'सक्रिय') : t('Inactive', 'निष्क्रिय')}
                    </span>
                  ),
                ],
                [
                  t('Actions', 'कार्य'),
                  (r) => (
                    <div className="row">
                      <Button
                        variant="outline"
                        disabled={r.builtIn === 'root'}
                        onClick={() => set(r)}
                      >
                        <ShieldCheck size={15} />
                        {t('Edit', 'संपादित करें')}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          set({
                            ...fresh,
                            name: r.name + ' (Copy)',
                            grants: r.grants.filter(
                              (c) => !['settings.manage', 'roles.manage'].includes(c),
                            ),
                          })
                        }
                      >
                        <Copy size={15} />
                        {t('Clone', 'प्रतिलिपि')}
                      </Button>
                    </div>
                  ),
                ],
              ]}
            />
            {role && (
              <Modal
                wide
                title={
                  (role.id ? role.name : t('New role', 'नई भूमिका')) +
                  ' · ' +
                  t('Permission matrix', 'अनुमति तालिका')
                }
                close={() => set(undefined)}
              >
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
                    toast.success(t('Role saved', 'भूमिका सहेजी गई'));
                    set(undefined);
                  }}
                >
                  <div className="grid2">
                    <Field label={t('Role name', 'भूमिका नाम')}>
                      <input name="name" required readOnly={!!role.builtIn} defaultValue={role.name} />
                    </Field>
                    <div className="row" style={{ alignSelf: 'end', paddingBottom: 6 }}>
                      {!role.builtIn && active(role.active)}
                      <span className="badge success">
                        {number(role.grants.length)} {t('selected', 'चयनित')}
                      </span>
                    </div>
                  </div>
                  <div className="spread admin-perm-toolbar">
                    <div className="rr-search-box grow">
                      <SearchIcon size={15} />
                      <input
                        aria-label={t('Filter permissions', 'अनुमति खोजें')}
                        placeholder={t('Filter permissions…', 'अनुमति खोजें…')}
                        value={query}
                        onChange={(e) => filter(e.target.value)}
                      />
                    </div>
                    <Button
                      variant="outline"
                      onClick={() =>
                        set({
                          ...role,
                          grants: Array.from(new Set([...role.grants, ...filtered])),
                        })
                      }
                    >
                      {t('Select visible', 'दिखने वाले चुनें')}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() =>
                        set({
                          ...role,
                          grants: role.grants.filter((g) => !filtered.includes(g)),
                        })
                      }
                    >
                      {t('Clear visible', 'साफ करें')}
                    </Button>
                  </div>
                  <div className="grid2">
                    {grouped.map(([group, permissions = []]) => {
                      const grantedInGroup = permissions.filter((p) => role.grants.includes(p)).length;
                      const allInGroup = grantedInGroup === permissions.length && permissions.length > 0;
                      return (
                        <fieldset key={group} className="admin-perm-group">
                          <div className="spread admin-perm-head">
                            <b>{group}</b>
                            <div className="row">
                              <small>
                                {grantedInGroup}/{permissions.length}
                              </small>
                              <Button
                                variant="ghost"
                                onClick={() =>
                                  set({
                                    ...role,
                                    grants: allInGroup
                                      ? role.grants.filter((g) => !permissions.includes(g))
                                      : Array.from(new Set([...role.grants, ...permissions])),
                                  })
                                }
                              >
                                {allInGroup ? t('None', 'कोई नहीं') : t('All', 'सभी')}
                              </Button>
                            </div>
                          </div>
                          {permissions.map((p) => (
                            <label key={p} className="row admin-perm-item">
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
                              <span>{p}</span>
                            </label>
                          ))}
                        </fieldset>
                      );
                    })}
                  </div>
                </Form>
              </Modal>
            )}
          </div>
        );
      }}
    </Load>
  );
}

function Masters() {
  const { catalog } = useApp(),
    [group, select] = useState('Department'),
    [edit, set] = useState<Master | null | undefined>();
  const groups: [string, string][] = [
    ['Department', t('Department', 'विभाग')],
    ['Institution', t('Institution', 'संस्था')],
    ['Affiliation', t('Affiliation', 'संबद्धता')],
    ['Kind', t('Record kind', 'प्रकार')],
    ['Size', t('Paper size', 'आकार')],
    ['Status', t('Status', 'स्थिति')],
  ];
  const rows = catalog.masters.filter((m) => m.group === group);
  return (
    <div className="stack">
      <div className="card spread">
        <div className="tabs tabs-compact" role="tablist" aria-label={t('Master groups', 'मास्टर समूह')}>
          {groups.map(([k, lbl]) => {
            const count = catalog.masters.filter((m) => m.group === k).length;
            return (
              <button
                key={k}
                role="tab"
                aria-selected={group === k}
                className={group === k ? 'active' : ''}
                onClick={() => select(k)}
              >
                {lbl} ({count})
              </button>
            );
          })}
        </div>
        {!['Size', 'Status'].includes(group) && add(() => set(null), t('Add item', 'नया मान'))}
      </div>
      <DataTable
        rows={rows}
        columns={[
          [t('Code', 'कोड'), (r) => <code className="rr-code">{r.code}</code>],
          ['English', (r) => <b>{r.en}</b>],
          ['हिन्दी', (r) => r.hi],
          [
            t('Badge style', 'बैज शैली'),
            (r) => (
              <span className={'badge ' + (r.color || 'neutral')}>
                {r.color || 'neutral'}
              </span>
            ),
          ],
          [t('Order', 'क्रम'), (r) => number(r.sort), { sortValue: (r) => r.sort }],
          [
            t('Active', 'सक्रिय'),
            (r) => (
              <span className={'badge ' + (r.active ? 'success' : 'neutral')}>
                {r.active ? t('Active', 'सक्रिय') : t('Inactive', 'निष्क्रिय')}
              </span>
            ),
          ],
          [
            '',
            (r) => (
              <Button variant="outline" onClick={() => set(r)}>
                <Pencil size={14} />
                {t('Edit', 'संपादित करें')}
              </Button>
            ),
          ],
        ]}
      />
      {edit !== undefined && (
        <Modal
          title={(edit ? t('Edit ', 'संपादित · ') : t('Add ', 'जोड़ें · ')) + group}
          close={() => set(undefined)}
        >
          <Form
            submit={async (d) => {
              await save('/masters', {
                ...edit,
                ...Object.fromEntries(d),
                group,
                sort: Number(d.get('sort')),
                active: d.has('active'),
              });
              toast.success(t('Master saved', 'मास्टर सहेजा गया'));
              set(undefined);
            }}
          >
            <div className="grid2">
              <Field label={t('Code', 'कोड')}>
                <input
                  required
                  name="code"
                  readOnly={!!edit}
                  defaultValue={edit?.code ?? ''}
                />
              </Field>
              <Field label={t('Sort order', 'क्रम')}>
                <input
                  required
                  name="sort"
                  type="number"
                  defaultValue={edit?.sort ?? rows.length + 1}
                />
              </Field>
            </div>
            <div className="grid2">
              <Field label="English">
                <input required name="en" defaultValue={edit?.en ?? ''} />
              </Field>
              <Field label="हिन्दी">
                <input required name="hi" defaultValue={edit?.hi ?? ''} />
              </Field>
            </div>
            <Field label={t('Color', 'रंग')}>
              <Select
                name="color"
                items={['neutral', 'success', 'warning', 'danger', 'primary'].map((x) => [x, x])}
                defaultValue={edit?.color ?? 'neutral'}
              />
            </Field>
            {active(edit?.active)}
          </Form>
        </Modal>
      )}
    </div>
  );
}

type TemplateFieldPreview = {
  key?: string;
  en?: string;
  hi?: string;
  type?: string;
  required?: boolean;
};

function Templates() {
  const { catalog, label, choices } = useApp(),
    [key, set] = useState<number>(),
    [schemaText, setSchemaText] = useState('');
  const item = catalog.templates.find((x) => x.id === key);
  const sample = [
    { key: 'subject', en: 'Subject', hi: 'विषय', type: 'text', required: true, max: 300 },
    { key: 'year', en: 'Year', hi: 'वर्ष', type: 'number', min: 1000, max: 9999 },
  ];
  const openModal = (templateId: number) => {
    const found = catalog.templates.find((x) => x.id === templateId);
    setSchemaText(JSON.stringify(found ? JSON.parse(found.schema) : sample, null, 2));
    set(templateId);
  };
  const parsedPreview = useMemo(() => {
    if (!schemaText.trim()) return { fields: [] as TemplateFieldPreview[], error: '' };
    try {
      const parsed = JSON.parse(schemaText);
      if (!Array.isArray(parsed))
        return { fields: [], error: t('Schema must be a JSON array', 'स्कीमा JSON सरणी होनी चाहिए') };
      return { fields: parsed as TemplateFieldPreview[], error: '' };
    } catch (e) {
      return { fields: [], error: message(e) };
    }
  }, [schemaText]);

  return (
    <div className="stack">
      <div className="card spread">
        <div>
          <h2>{t('Metadata templates', 'मेटाडेटा टेम्पलेट')}</h2>
          <small>
            {t(
              'Define dynamic form fields captured per record kind and affiliation.',
              'प्रत्येक अभिलेख प्रकार व संबद्धता के लिए मेटाडेटा फ़ील्ड तय करें।',
            )}
          </small>
        </div>
        {add(() => openModal(0), t('New template', 'नया टेम्पलेट'))}
      </div>
      <DataTable
        rows={catalog.templates}
        columns={[
          [t('Record type', 'अभिलेख प्रकार'), (x) => <b>{label(x.kind)}</b>],
          [
            t('Affiliation', 'संबद्धता'),
            (x) => (x.affiliation ? label(x.affiliation) : t('Any', 'सभी')),
          ],
          [t('Revision', 'संस्करण'), (x) => <code className="rr-code">v{x.revision}</code>, { sortValue: (x) => x.revision }],
          [
            t('Fields', 'फ़ील्ड'),
            (x) => {
              try {
                return `${(JSON.parse(x.schema) as unknown[]).length} ${t('fields', 'फ़ील्ड')}`;
              } catch {
                return '—';
              }
            },
            {
              sortValue: (x) => {
                try {
                  return (JSON.parse(x.schema) as unknown[]).length;
                } catch {
                  return 0;
                }
              },
            },
          ],
          [
            t('State', 'स्थिति'),
            (x) => (
              <span className={'badge ' + (x.active ? 'success' : 'neutral')}>
                {x.active ? t('Active', 'सक्रिय') : t('Retained', 'संरक्षित')}
              </span>
            ),
          ],
          [
            '',
            (x) =>
              x.active ? (
                <Button variant="outline" onClick={() => openModal(x.id)}>
                  <Plus size={14} />
                  {t('New version', 'नया संस्करण')}
                </Button>
              ) : (
                <small>{t('Historical', 'पुराना')}</small>
              ),
          ],
        ]}
      />
      {key !== undefined && (
        <Modal wide title={t('Metadata template', 'मेटाडेटा टेम्पलेट')} close={() => set(undefined)}>
          <Form
            submit={async (d) => {
              if (parsedPreview.error) throw Error(parsedPreview.error);
              await save('/templates', {
                kind: Number(d.get('kind')),
                affiliation: Number(d.get('affiliation')) || null,
                fields: JSON.parse(schemaText),
                previous: item?.id ?? null,
              });
              toast.success(t('Template published', 'टेम्पलेट सहेजा गया'));
              set(undefined);
            }}
          >
            <div className="grid2">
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
            </div>
            <div className="split">
              <div className="stack">
                <div className="spread">
                  <div className="row">
                    <strong>JSON Schema</strong>
                    <Tip>
                      {t('Field types', 'प्रकार')} · text, number, date, boolean, dropdown,
                      multiselect. options = [&#123;"code":"a","en":"A","hi":"ए"&#125;]. min, max,
                      pattern, help, helpHi, error, errorHi.
                    </Tip>
                  </div>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      try {
                        const list = JSON.parse(schemaText);
                        if (Array.isArray(list)) {
                          list.push({
                            key: 'field_' + (list.length + 1),
                            en: 'New field',
                            hi: 'नया फ़ील्ड',
                            type: 'text',
                            required: false,
                          });
                          setSchemaText(JSON.stringify(list, null, 2));
                        }
                      } catch {
                        /* ignore when invalid JSON */
                      }
                    }}
                  >
                    <Plus size={14} />
                    {t('Insert field', 'फ़ील्ड जोड़ें')}
                  </Button>
                </div>
                <textarea
                  aria-label="JSON"
                  rows={16}
                  className="font-mono"
                  name="schema"
                  value={schemaText}
                  onChange={(e) => setSchemaText(e.target.value)}
                />
                {parsedPreview.error && <ErrorBox error={parsedPreview.error} />}
              </div>
              <div className="stack">
                <strong>
                  {t('Field preview', 'फ़ील्ड पूर्वावलोकन')} ({parsedPreview.fields.length})
                </strong>
                <div className="admin-template-preview">
                  {parsedPreview.fields.length === 0 ? (
                    <small>{t('No fields parsed', 'कोई फ़ील्ड नहीं')}</small>
                  ) : (
                    parsedPreview.fields.map((f, idx) => (
                      <div key={(f.key ?? 'f') + idx} className="admin-preview-field">
                        <div className="spread">
                          <b>{t(f.en || f.key || 'Field', f.hi || f.en || f.key || 'फ़ील्ड')}</b>
                          <div className="row">
                            <code className="rr-code">{f.type || 'text'}</code>
                            {f.required && (
                              <span className="badge warning">{t('Required', 'अनिवार्य')}</span>
                            )}
                          </div>
                        </div>
                        <small>key: {f.key || '—'}</small>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </Form>
        </Modal>
      )}
    </div>
  );
}

type Values = Record<string, string | boolean | number>;

function Settings() {
  const q = useRead<Values>('/settings');
  const [draft, setDraft] = useState<Values | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, fail] = useState('');

  useEffect(() => {
    if (q.data) setDraft(q.data);
  }, [q.data]);

  const categories: {
    id: string;
    title: string;
    desc: string;
    icon: typeof Shield;
    keys: string[];
  }[] = [
    {
      id: 'security',
      title: t('Security & passwords', 'सुरक्षा और पासवर्ड'),
      desc: t(
        'Password complexity, history enforcement, and brute-force account lockout.',
        'पासवर्ड नियम, इतिहास और गलत प्रयासों पर लॉकआउट नीति।',
      ),
      icon: Shield,
      keys: ['minLength', 'complex', 'expiryDays', 'history', 'failLimit', 'lockMinutes'],
    },
    {
      id: 'sessions',
      title: t('Sessions & tokens', 'सत्र और टोकन'),
      desc: t(
        'Token lifetime, idle inactivity sign-out, and maximum session ceiling.',
        'एक्सेस टोकन अवधि, निष्क्रियता समय-सीमा और अधिकतम सत्र।',
      ),
      icon: KeyRound,
      keys: ['jwtMinutes', 'idleMinutes', 'sessionHours'],
    },
    {
      id: 'capture',
      title: t('Numbering, capture & OCR', 'क्रमांकन, स्कैन और OCR'),
      desc: t(
        'Record numbering pattern, permitted file formats, vault folder, and OCR engine.',
        'अभिलेख संख्या प्रारूप, मान्य फ़ाइल प्रकार, भंडारण फ़ोल्डर और OCR इंजन।',
      ),
      icon: Sliders,
      keys: ['prefix', 'types', 'maxBytes', 'folder', 'ocr', 'engine'],
    },
    {
      id: 'workflow',
      title: t('Workflow & retention', 'कार्यप्रवाह और अवधारण'),
      desc: t(
        'Review reopening permissions and permanent purge timeline for deleted records.',
        'समीक्षित अभिलेख पुनः खोलने और हटाए गए दस्तावेज़ मिटने की अवधि।',
      ),
      icon: Workflow,
      keys: ['reopen', 'retentionDays'],
    },
    {
      id: 'integration',
      title: t('e-Office integration', 'ई-ऑफिस एकीकरण'),
      desc: t(
        'Delivery transport mode, destination endpoint profile, timeouts, and retries.',
        'वितरण माध्यम, गंतव्य प्रोफ़ाइल, टाइमआउट और पुनः प्रयास सीमा।',
      ),
      icon: FileUp,
      keys: ['mode', 'destination', 'timeout', 'attempts'],
    },
    {
      id: 'modules',
      title: t('Feature modules', 'सिस्टम मॉड्यूल'),
      desc: t(
        'Enable or hide workspace modules across the sidebar and record views.',
        'साइडबार व अभिलेख दृश्यों में मुख्य मॉड्यूल चालू या बंद करें।',
      ),
      icon: Database,
      keys: ['maps', 'physical', 'barcode', 'delivery'],
    },
    {
      id: 'operations',
      title: t('Locale & operations', 'भाषा और संचालन'),
      desc: t(
        'Default interface language, export ceiling, and automated backup schedule.',
        'डिफ़ॉल्ट भाषा, रिपोर्ट निर्यात सीमा और दैनिक बैकअप समय।',
      ),
      icon: SettingsIcon,
      keys: ['language', 'reportRows', 'backupHour'],
    },
  ];

  const opts: Record<string, [string, string][]> = {
    mode: [
      ['Manual', 'Manual'],
      ['File Export', 'File Export'],
      ['REST API', 'REST API'],
      ['SFTP', 'SFTP'],
    ],
    language: [
      ['en', 'English (en)'],
      ['hi', 'हिन्दी (hi)'],
    ],
    ocr: [
      ['eng', 'English (eng)'],
      ['hin', 'Hindi (hin)'],
      ['eng+hin', 'English + Hindi (eng+hin)'],
    ],
    engine: [
      ['Tesseract', 'Tesseract'],
      ['PaddleOCR', 'PaddleOCR'],
    ],
  };

  const labels: Record<string, string> = {
    complex: t('Require mixed characters in passwords', 'पासवर्ड में अलग-अलग प्रकार के अक्षर आवश्यक'),
    reopen: t('Allow reopening reviewed records', 'समीक्षित अभिलेख फिर खोलें'),
    maps: t('A0 map attachments', 'A0 मानचित्र संलग्नक'),
    physical: t('Physical record room', 'भौतिक अभिलेख कक्ष'),
    barcode: t('Barcode tools', 'बारकोड उपकरण'),
    delivery: t('e-Office uploads', 'ई-ऑफिस अपलोड'),
    retentionDays: t('Keep deleted documents (days)', 'हटाए गए दस्तावेज़ रखने के दिन'),
    minLength: t('Minimum password length', 'न्यूनतम पासवर्ड लंबाई'),
    expiryDays: t('Password expiry (days, 0 = never)', 'पासवर्ड समाप्ति (दिन, 0 = नहीं)'),
    history: t('Previous passwords remembered', 'पिछले पासवर्ड इतिहास'),
    failLimit: t('Failed sign-in lock threshold', 'गलत लॉगिन लॉक सीमा'),
    lockMinutes: t('Lock duration (minutes)', 'लॉक अवधि (मिनट)'),
    jwtMinutes: t('Access token lifetime (minutes)', 'एक्सेस टोकन अवधि (मिनट)'),
    idleMinutes: t('Idle timeout (minutes)', 'निष्क्रिय समय-सीमा (मिनट)'),
    sessionHours: t('Maximum session (hours)', 'अधिकतम सत्र (घंटे)'),
    prefix: t('Record number pattern', 'अभिलेख संख्या प्रारूप'),
    types: t('Allowed file extensions', 'मान्य फ़ाइल एक्सटेंशन'),
    maxBytes: t('Maximum file size (bytes)', 'अधिकतम फ़ाइल आकार (बाइट्स)'),
    folder: t('Vault storage folder', 'भंडारण फ़ोल्डर'),
    ocr: t('OCR languages', 'OCR भाषाएँ'),
    engine: t('Recognition engine', 'पहचान इंजन'),
    mode: t('Delivery method', 'वितरण माध्यम'),
    destination: t('Destination profile', 'गंतव्य प्रोफ़ाइल'),
    timeout: t('Request timeout (seconds)', 'टाइमआउट (सेकंड)'),
    attempts: t('Maximum retry attempts', 'अधिकतम प्रयास'),
    language: t('Default language', 'डिफ़ॉल्ट भाषा'),
    reportRows: t('Report export row limit', 'रिपोर्ट पंक्ति सीमा'),
    backupHour: t('Daily backup hour (0–23 UTC)', 'दैनिक बैकअप घंटा (0–23)'),
  };

  const hints: Record<string, string> = {
    prefix: t('Tokens: {YYYY} year, {SEQ:8} sequence', 'टोकन: {YYYY} वर्ष, {SEQ:8} क्रम'),
    retentionDays: t(
      '1–3650 days from deletion. Shortening retention purges older deleted files sooner.',
      'हटाने से 1–3650 दिन। अवधि घटाने पर पुराने हटाए गए दस्तावेज़ जल्दी मिट सकते हैं।',
    ),
    maps: t('Shows A0 map upload & sheet tools on records.', 'अभिलेखों पर A0 मानचित्र संलग्नक दिखाएँ।'),
    physical: t('Shows Record room navigation and shelf tracking.', 'अभिलेख कक्ष व शेल्फ ट्रैकिंग दिखाएँ।'),
    barcode: t('Enables barcode label fields and printing.', 'बारकोड लेबल और प्रिंटिंग सक्षम करें।'),
    delivery: t('Enables e-Office export & dispatch queues.', 'ई-ऑफिस अपलोड और वितरण कतार दिखाएँ।'),
    reopen: t('Allows authorized roles to reopen verified records.', 'समीक्षित अभिलेख पुनः खोलने की अनुमति।'),
    complex: t('Requires upper, lower, digit, and symbol characters.', 'बड़े, छोटे अक्षर, अंक व चिह्न अनिवार्य।'),
  };

  return (
    <Load query={q}>
      {(serverData) => {
        const current = draft ?? serverData;
        const changedKeys = Object.keys(serverData).filter((k) => current[k] !== serverData[k]);

        const setVal = (k: string, val: string | boolean | number) => {
          setDraft((prev) => ({ ...(prev ?? serverData), [k]: val }));
          fail('');
        };

        async function applyChanges() {
          if (!changedKeys.length || saving) return;
          if (
            Number(current.retentionDays) < Number(serverData.retentionDays) &&
            !confirm(
              t(
                'Shortening retention can permanently remove documents already in Deleted. Continue?',
                'अवधि घटाने से पहले हटाए गई फ़ाइलें स्थायी रूप से मिट सकती हैं। जारी रखें?',
              ),
            )
          )
            return;
          setSaving(true);
          fail('');
          try {
            await save('/settings', current, 'PUT');
            await q.refetch();
            toast.success(t('Settings saved', 'सेटिंग सहेजी गई'));
          } catch (e) {
            fail(message(e));
          } finally {
            setSaving(false);
          }
        }

        return (
          <div className="stack">
            <div className="card spread settings-topbar compact-card">
              <div>
                <h2>{t('System configuration', 'सिस्टम विन्यास')}</h2>
                <small>
                  {t(
                    'Edit any setting directly below, then save your batch of changes together.',
                    'नीचे सीधे कोई भी मान बदलें और बदलाव एक साथ सहेजें।',
                  )}
                </small>
              </div>
              <div className="row">
                {changedKeys.length > 0 && (
                  <span className="badge warning">
                    {number(changedKeys.length)} {t('unsaved changes', 'असहेजे बदलाव')}
                  </span>
                )}
                <Button
                  variant="outline"
                  disabled={!changedKeys.length || saving}
                  onClick={() => {
                    setDraft(serverData);
                    fail('');
                  }}
                >
                  <RotateCcw size={15} />
                  {t('Reset', 'रीसेट')}
                </Button>
                <Button disabled={!changedKeys.length || saving} onClick={() => void applyChanges()}>
                  <Save size={15} />
                  {saving ? t('Saving…', 'सहेज रहे हैं…') : t('Save settings', 'सेटिंग सहेजें')}
                </Button>
              </div>
            </div>

            {error && <ErrorBox error={error} retry={() => void q.refetch()} />}

            <div className="grid2 settings-grid">
              {categories.map((group) => {
                const Icon = group.icon;
                const boolKeys = group.keys.filter((k) => typeof serverData[k] === 'boolean');
                const inputKeys = group.keys.filter((k) => typeof serverData[k] !== 'boolean');
                return (
                  <section key={group.id} className="card stack settings-group-card">
                    <div className="spread settings-group-head">
                      <div className="row">
                        <span className="glyph">
                          <Icon size={20} />
                        </span>
                        <div>
                          <h2>{group.title}</h2>
                          <small>{group.desc}</small>
                        </div>
                      </div>
                    </div>

                    {boolKeys.length > 0 && (
                      <div className="settings-toggles-grid">
                        {boolKeys.map((k) => {
                          const isDirty = current[k] !== serverData[k];
                          return (
                            <div
                              key={k}
                              className={'setting-toggle-card ' + (isDirty ? 'dirty' : '')}
                            >
                              <div className="stack" style={{ gap: 4 }}>
                                <b>{labels[k]}</b>
                                {hints[k] && <small>{hints[k]}</small>}
                              </div>
                              <Switch
                                label={labels[k]}
                                checked={Boolean(current[k])}
                                disabled={saving}
                                onChange={(v) => setVal(k, v)}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {inputKeys.length > 0 && (
                      <div className="settings-fields-grid">
                        {inputKeys.map((k) => {
                          const isNum = typeof serverData[k] === 'number';
                          const isDirty = current[k] !== serverData[k];
                          return (
                            <Field
                              key={k}
                              label={
                                <span className="row">
                                  {labels[k]}
                                  {isDirty && <span className="badge warning">{t('Modified', 'बदला गया')}</span>}
                                </span>
                              }
                            >
                              {opts[k] ? (
                                <Select
                                  value={String(current[k])}
                                  items={opts[k]}
                                  onChange={(e) => setVal(k, e.target.value)}
                                />
                              ) : (
                                <input
                                  type={isNum ? 'number' : 'text'}
                                  min={k === 'retentionDays' ? 1 : isNum ? 0 : undefined}
                                  max={
                                    k === 'retentionDays'
                                      ? 3650
                                      : k === 'backupHour'
                                        ? 23
                                        : undefined
                                  }
                                  value={String(current[k] ?? '')}
                                  onChange={(e) =>
                                    setVal(k, isNum ? Number(e.target.value) : e.target.value)
                                  }
                                />
                              )}
                              {k === 'maxBytes' && (
                                <small>
                                  ≈ {Math.round((Number(current[k]) || 0) / 1048576)} MB
                                </small>
                              )}
                              {hints[k] && <small>{hints[k]}</small>}
                            </Field>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        );
      }}
    </Load>
  );
}

function Import() {
  const { choices, flags } = useApp();
  const buildSample = () =>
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
    );
  const [text, set] = useState(buildSample);
  const [check, result] = useState<{
    digest: string;
    errors: { row: number; error: string }[];
    result?: unknown[];
  }>();
  const commit = check && check.errors.length === 0;
  return (
    <div className="stack">
      <section className="card stack">
        <div className="spread">
          <div>
            <h2>{t('Bulk JSON record import', 'सामूहिक JSON अभिलेख आयात')}</h2>
            <small>
              {t(
                'Up to 500 rows per batch. Assign one stable UUID per row, validate, then commit.',
                'प्रति बैच अधिकतम 500 पंक्तियाँ। प्रति पंक्ति स्थायी UUID दें, जाँचें और आयात करें।',
              )}
            </small>
          </div>
          <div className="row">
            <Button
              variant="outline"
              onClick={() => {
                set(buildSample());
                result(undefined);
              }}
            >
              <RotateCcw size={14} />
              {t('Sample row', 'नमूना पंक्ति')}
            </Button>
            <label className="btn outline">
              <FileUp size={14} />
              {t('Load .json file', '.json फ़ाइल चुनें')}
              <input
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  void file.text().then((content) => {
                    set(content);
                    result(undefined);
                  });
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>

        <div className="admin-import-steps" aria-label={t('Import steps', 'आयात चरण')}>
          <span className={'badge ' + (!check ? 'success' : 'neutral')}>
            1. {t('Prepare JSON', 'JSON तैयार करें')}
          </span>
          <span className={'badge ' + (check && !commit ? 'warning' : 'neutral')}>
            2. {t('Validate rows', 'पंक्तियाँ जाँचें')}
          </span>
          <span className={'badge ' + (commit ? 'success' : 'neutral')}>
            3. {t('Commit batch', 'आयात लागू करें')}
          </span>
        </div>

        <details className="admin-grants-preview">
          <summary>{t('Master IDs reference', 'मास्टर आईडी संदर्भ')}</summary>
          <div className="filters" style={{ marginTop: 10 }}>
            {['Department', 'Institution', 'Affiliation', 'Kind', 'Size'].map((g) => (
              <div key={g} className="admin-preview-field">
                <b>{g}</b>
                <small>
                  {choices(g)
                    .map((x) => x.join(' = '))
                    .join(', ')}
                </small>
              </div>
            ))}
          </div>
        </details>

        <Form
          action={commit ? t('Commit import', 'आयात करें') : t('Validate payload', 'डेटा जाँचें')}
          confirmText={commit ? t('Create these records?', 'ये अभिलेख बनाएँ?') : undefined}
          submit={async () => {
            const data = await save<{
              digest: string;
              errors: { row: number; error: string }[];
              result: unknown[];
            }>('/import', { rows: JSON.parse(text), digest: commit ? check.digest : null });
            result(data);
            if (commit)
              toast.success(
                String(data.result.length) + t(' records imported', ' अभिलेख आयात हुए'),
              );
          }}
        >
          <textarea
            rows={16}
            className="font-mono"
            aria-label="JSON"
            value={text}
            onChange={(e) => {
              set(e.target.value);
              result(undefined);
            }}
          />
        </Form>

        {commit && (
          <div className="badge success">
            <Check size={15} />
            {t(
              'Validation passed. Click Commit import above to create these records.',
              'जाँच सफल। अभिलेख बनाने के लिए ऊपर आयात करें पर क्लिक करें।',
            )}
          </div>
        )}

        {check && check.errors.length > 0 && (
          <DataTable
            rows={check.errors}
            columns={[
              [t('Row #', 'पंक्ति'), (e) => <code className="rr-code">#{e.row}</code>],
              [t('Validation error', 'त्रुटि'), (e) => <span className="badge danger">{e.error}</span>],
            ]}
          />
        )}
      </section>
    </div>
  );
}

function Employees() {
  const { choices, label } = useApp(),
    q = useRead<{ id: number; version: number; name: string; department: number; state: string }[]>(
      '/employees',
    ),
    [id, set] = useState<number>();
  const entry = q.data?.find((e) => e.id === id);
  return (
    <div className="stack">
      <div className="card spread">
        <div>
          <h2>{t('Record room borrowers', 'अभिलेख कक्ष प्राप्तकर्ता')}</h2>
          <small>
            {t(
              'Registered staff authorized to borrow physical files.',
              'भौतिक फ़ाइलें जारी करने के लिए पंजीकृत कर्मचारी।',
            )}
          </small>
        </div>
        {add(() => set(0), t('Add employee', 'कर्मचारी जोड़ें'))}
      </div>
      <Load query={q}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={[
              [t('Name', 'नाम'), (e) => <b>{e.name}</b>],
              [t('Department', 'विभाग'), (e) => label(e.department)],
              [t('Status', 'स्थिति'), (e) => <Badge value={e.state} />],
              [
                '',
                (e) => (
                  <Button variant="outline" onClick={() => set(e.id)}>
                    <Pencil size={14} />
                    {t('Edit', 'संपादित करें')}
                  </Button>
                ),
              ],
            ]}
          />
        )}
      </Load>
      {id !== undefined && (
        <Modal
          title={entry ? entry.name : t('New employee', 'नया कर्मचारी')}
          close={() => set(undefined)}
        >
          <Form
            submit={async (d) => {
              await save('/employees', {
                ...entry,
                ...Object.fromEntries(d),
                department: Number(d.get('department')),
              });
              toast.success(t('Employee saved', 'कर्मचारी सहेजा गया'));
              set(undefined);
            }}
          >
            <Field label={t('Name', 'नाम')}>
              <input name="name" required defaultValue={entry?.name} />
            </Field>
            <div className="grid2">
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
                  defaultValue={entry?.state ?? 'Active'}
                />
              </Field>
            </div>
          </Form>
        </Modal>
      )}
    </div>
  );
}
