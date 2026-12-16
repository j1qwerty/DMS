import { createRoot } from 'react-dom/client';
import { lazy, Suspense, useEffect, useState } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  NavLink,
  Link,
  useNavigate,
  useLocation,
  Navigate,
} from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { HubConnectionBuilder, HttpTransportType } from '@microsoft/signalr';
import { Toaster, toast } from 'sonner';
import {
  Archive,
  History,
  LayoutDashboard,
  Files,
  Layers,
  ScanLine,
  ClipboardCheck,
  Send,
  ChartColumn,
  Warehouse,
  Shield,
  Settings,
  Search,
  Moon,
  Sun,
  LogOut,
  Menu,
  Bell,
  CircleHelp,
  KeyRound,
  Plus,
  Languages,
  LockKeyhole,
  BookOpen,
  ArrowRight,
  ArrowLeft,
  CheckCheck,
  ChevronDown,
  Droplets,
  Map as MapIcon,
} from 'lucide-react';
import {
  AppContext,
  Button,
  Action,
  Form,
  Field,
  Header,
  Modal,
  Load,
  Badge,
  MetricCard,
  Pop,
  cache,
  fmt,
  invalidate,
  number,
  refresh,
  request,
  save,
  setToken,
  statusTone,
  apiBase,
  apiRequestBase,
  localApi,
  vpsApi,
  setApiBase,
  selectDefaultApi,
  t,
  token,
  useApp,
  useBack,
  useRead,
  message,
  ErrorBox,
  type Profile,
  type Session,
  type Flags,
  type DemoAccount,
  type Page,
} from './core';
import '@fontsource-variable/inter';
import '@fontsource-variable/noto-sans-devanagari';
import './styles.css';
import { QueueAgent } from './upload';
import { buildRoomTree, type Locations } from './roomLayout';
import type { Catalog } from './core';

const Records = lazy(() => import('./records')),
  Activities = lazy(() => import('./admin/Activities')),
  Admin = lazy(() => import('./admin/Admin')),
  Desk = lazy(() => import('./Desk')),
  Capture = lazy(() => import('./Capture')),
  Physical = lazy(() => import('./Physical'));
const root = document.documentElement;
root.lang = localStorage.lang || 'en';
const savedTheme = localStorage.theme;
root.dataset.theme =
  savedTheme === 'light' || savedTheme === 'blue' || savedTheme === 'dark' ? savedTheme : 'light';
function Brand() {
  return (
    <div className="brand">
      <span>
        <Archive />
      </span>
      <div>
        Record Room<small>{t('Document management', 'दस्तावेज़ प्रबंधन')}</small>
      </div>
    </div>
  );
}
function Preferences({ update }: { update: () => void }) {
  const theme = root.dataset.theme || 'light';
  const chooseTheme = (next: 'light' | 'blue' | 'dark') => {
    root.dataset.theme = localStorage.theme = next;
    update();
  };
  return (
    <>
      <Button
        variant="ghost"
        title="English / हिन्दी"
        onClick={() => {
          root.lang = localStorage.lang = t('hi', 'en');
          update();
        }}
      >
        <Languages />
        {t('हिन्दी', 'EN')}
      </Button>
      <div className="theme-switcher" role="group" aria-label={t('Theme', 'थीम')}>
        <button
          type="button"
          className={theme === 'light' ? 'active' : ''}
          aria-pressed={theme === 'light'}
          title={t('Light theme', 'लाइट थीम')}
          aria-label={t('Light theme', 'लाइट थीम')}
          onClick={() => chooseTheme('light')}
        >
          <Sun size={15} />
        </button>
        <button
          type="button"
          className={theme === 'blue' ? 'active' : ''}
          aria-pressed={theme === 'blue'}
          title={t('Light blue theme', 'हल्का नीला थीम')}
          aria-label={t('Light blue theme', 'हल्का नीला थीम')}
          onClick={() => chooseTheme('blue')}
        >
          <Droplets size={15} />
        </button>
        <button
          type="button"
          className={theme === 'dark' ? 'active' : ''}
          aria-pressed={theme === 'dark'}
          title={t('Dark theme', 'डार्क थीम')}
          aria-label={t('Dark theme', 'डार्क थीम')}
          onClick={() => chooseTheme('dark')}
        >
          <Moon size={15} />
        </button>
      </div>
    </>
  );
}
function Password({ user, logout }: { user: Profile; logout: () => void }) {
  return (
    <Form
      action={t('Change password', 'पासवर्ड बदलें')}
      submit={async (d) => {
        if (d.get('password') !== d.get('repeat'))
          throw Error(t('Passwords differ', 'पासवर्ड मेल नहीं खाते'));
        await request('/password', 'POST', Object.fromEntries(d));
        toast.success(t('Sign in with your new password', 'नए पासवर्ड से लॉगिन करें'));
        logout();
      }}
    >
      <p>
        {t('At least', 'कम से कम')} {user.minLength} {t('characters', 'अक्षर')}
        {user.complex &&
          t(', with upper and lower case, a number and a symbol.', ', बड़े और छोटे अक्षर, अंक व चिह्न।')}
      </p>
      {['current', 'password', 'repeat'].map((k, i) => (
        <Field
          key={k}
          label={
            [
              t('Current password', 'मौजूदा पासवर्ड'),
              t('New password', 'नया पासवर्ड'),
              t('Confirm password', 'पुष्टि करें'),
            ][i]
          }
        >
          <input
            required
            autoComplete={i ? 'new-password' : 'current-password'}
            type="password"
            name={k}
            minLength={i ? user.minLength : 1}
            pattern={
              i && user.complex
                ? '(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^a-zA-Z0-9]).+'
                : undefined
            }
          />
        </Field>
      ))}
    </Form>
  );
}
function ApiEndpointPicker() {
  const [current, setCurrent] = useState(apiBase);
  const [custom, setCustom] = useState(apiBase !== localApi && apiBase !== vpsApi ? apiBase : '');
  const [checking, setChecking] = useState(!localStorage.getItem('fresh-api-endpoint'));
  useEffect(() => {
    if (localStorage.getItem('fresh-api-endpoint')) return;
    void selectDefaultApi().then(() => {
      setCurrent(apiBase);
      setChecking(false);
    });
  }, []);
  const choose = (endpoint: string) => {
    setApiBase(endpoint);
    setCurrent(endpoint);
  };
  return (
    <div className="stack">
      <Field label={t('API connection', 'API कनेक्शन')}>
        <select
          value={current === localApi ? 'local' : current === vpsApi ? 'vps' : 'custom'}
          onChange={(event) => {
            if (event.target.value === 'local') choose(localApi);
            if (event.target.value === 'vps') choose(vpsApi);
          }}
        >
          <option value="local">Local · {localApi}</option>
          <option value="vps">VPS · {vpsApi}</option>
          {current !== localApi && current !== vpsApi && (
            <option value="custom">Custom endpoint</option>
          )}
        </select>
      </Field>
      <div className="row">
        <input
          aria-label={t('Custom API endpoint', 'कस्टम API endpoint')}
          type="url"
          placeholder="https://api.example.com"
          value={custom}
          onChange={(event) => setCustom(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          disabled={
            !/^https:\/\//i.test(custom) &&
            !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(custom)
          }
          onClick={() => choose(custom)}
        >
          {t('Use endpoint', 'उपयोग करें')}
        </Button>
      </div>
      <small role="status">
        {checking
          ? t(
              'Trying the local API for up to 5 seconds, then the VPS.',
              'पहले 5 सेकंड स्थानीय API, फिर VPS से जुड़ रहे हैं।',
            )
          : t(
              'API requests use HTTPS where available and signed JWT sessions.',
              'API अनुरोध HTTPS और हस्ताक्षरित JWT सत्र उपयोग करते हैं।',
            )}
      </small>
    </div>
  );
}

const sessionHint = 'fresh.session';

function App() {
  const [user, setUser] = useState<Profile | null | undefined>(() =>
      localStorage.getItem(sessionHint) ? undefined : null,
    ),
    [, render] = useState(0),
    [apiModal, setApiModal] = useState(false);
  const update = () => render((n) => n + 1);
  function signed(s: Session) {
    localStorage.setItem(sessionHint, '1');
    setToken(s.token);
    setUser(s.profile);
    if (!localStorage.lang) root.lang = s.profile.language;
  }
  function logout() {
    localStorage.removeItem(sessionHint);
    setToken('');
    cache.clear();
    setUser(null);
  }
  useEffect(() => {
    if (!localStorage.getItem('fresh-api-endpoint')) void selectDefaultApi();
    if (localStorage.getItem(sessionHint)) void refresh().then(signed).catch(logout);
    window.addEventListener('signedout', logout);
    return () => window.removeEventListener('signedout', logout);
  }, []);
  if (user === undefined)
    return <div className="skeleton">{t('Opening workspace…', 'खुल रहा है…')}</div>;
  if (!user || user.forced)
    return (
      <div className="login">
        <section>
          <Brand />
          <div className="archive-art" aria-hidden="true">
            {Array.from({ length: 21 }, (_, i) => (
              <i key={i} />
            ))}
          </div>
          <div>
            <small>{t('DIGITAL ARCHIVE', 'डिजिटल अभिलेख')}</small>
            <h1>{t('A home for every record.', 'हर अभिलेख का अपना स्थान।')}</h1>
          </div>
        </section>
        <main>
          <div className="row end">
            <Preferences update={update} />
            <Button
              className="icon"
              variant="ghost"
              aria-label={t('API connection settings', 'API कनेक्शन सेटिंग')}
              title={t('API connection settings', 'API कनेक्शन सेटिंग')}
              onClick={() => setApiModal(true)}
            >
              <Settings />
            </Button>
          </div>
          <article className="stack">
            <div className="mobile">
              <Brand />
            </div>
            <span className="glyph">
              <LockKeyhole />
            </span>
            <h1>{user ? t('Set a new password', 'नया पासवर्ड बनाएँ') : t('Sign in', 'साइन इन')}</h1>
            {user ? (
              <>
                <Password user={user} logout={logout} />
                <Action
                  variant="ghost"
                  run={async () => {
                    await request('/logout', 'POST');
                    logout();
                  }}
                >
                  {t('Sign out', 'लॉग आउट')}
                </Action>
              </>
            ) : (
              <>
                <p>
                  {t(
                    'Use your staff account to open the register.',
                    'रजिस्टर खोलने के लिए अपना कर्मचारी खाता उपयोग करें।',
                  )}
                </p>
                <Form
                  action={t('Continue', 'आगे बढ़ें')}
                  submit={async (d) =>
                    signed(await request<Session>('/login', 'POST', Object.fromEntries(d), false))
                  }
                >
                  <Field label={t('Username', 'उपयोगकर्ता नाम')}>
                    <input autoComplete="username" required name="login" autoFocus />
                  </Field>
                  <Field label={t('Password', 'पासवर्ड')}>
                    <input
                      autoComplete="current-password"
                      required
                      type="password"
                      name="password"
                    />
                  </Field>
                </Form>
                {import.meta.env.DEV && <DemoSignIn signed={signed} />}
              </>
            )}
          </article>
        </main>
        {apiModal && (
          <Modal title={t('API connection', 'API कनेक्शन')} close={() => setApiModal(false)}>
            <ApiEndpointPicker />
          </Modal>
        )}
      </div>
    );
  return <Workspace initial={user} update={update} logout={logout} />;
}
function DemoSignIn({ signed }: { signed: (value: Session) => void }) {
  const [accounts, setAccounts] = useState<DemoAccount[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void fetch(apiRequestBase() + '/api/demo-accounts', { signal: abort.signal, cache: 'no-store' })
      .then(async (response) => {
        if (response.status === 404) return [];
        if (!response.ok)
          throw Error(
            t(
              'Could not reach the local API. Start it on port 5299 and retry.',
              'स्थानीय API उपलब्ध नहीं है। पोर्ट 5299 पर शुरू करें और फिर कोशिश करें।',
            ),
          );
        return (await response.json()) as DemoAccount[];
      })
      .then(setAccounts)
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setError(message(error));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [attempt]);

  async function signIn(account: DemoAccount) {
    setPending(account.login);
    setError('');
    try {
      signed(
        await request<Session>(
          '/login',
          'POST',
          { login: account.login, password: account.password },
          false,
        ),
      );
    } catch (error) {
      setError(message(error));
    } finally {
      setPending('');
    }
  }

  if (!loading && !error && !accounts?.length) return null;
  return (
    <div className="stack demo-accounts" aria-labelledby="demo-accounts-title">
      <h2 id="demo-accounts-title">{t('Demo accounts', 'डेमो खाते')}</h2>
      {loading && (
        <small role="status">{t('Loading demo accounts…', 'डेमो खाते लोड हो रहे हैं…')}</small>
      )}
      {error && (
        <ErrorBox
          error={error}
          retry={() => {
            setError('');
            setLoading(true);
            retry((n) => n + 1);
          }}
        />
      )}
      {!!accounts?.length && (
        <div className="demo-grid">
          {accounts.map((account) => (
            <button
              className="demo-account"
              type="button"
              key={account.login}
              disabled={!!pending}
              onClick={() => void signIn(account)}
            >
              <b>{account.role}</b>
              <small>{account.login}</small>
              <code>{account.password}</code>
              <span>
                {pending === account.login
                  ? t('Signing in…', 'साइन इन हो रहा है…')
                  : t('One-click sign-in', 'एक क्लिक से लॉगिन')}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Workspace({
  initial,
  logout,
  update,
}: {
  initial: Profile;
  logout: () => void;
  update: () => void;
}) {
  const me = useRead<Profile>('/me', 30000),
    catalog = useRead<Catalog>('/catalog', 45000);
  const user = me.data ?? initial;
  const [warning, warn] = useState(false);
  useEffect(() => {
    let last = Date.parse(initial.seen),
      sent = last;
    const active = () => {
      const now = Date.now();
      if (now - last >= user.idleMinutes * 60000) return;
      last = now;
      warn(false);
      if (now - sent > 20000) {
        sent = now;
        void request('/activity', 'POST').catch(() => {});
      }
    };
    const timer = setInterval(() => {
      const left = user.idleMinutes * 60000 - (Date.now() - last);
      if (left <= 0) {
        void request('/logout', 'POST', undefined, false).catch(() => {});
        logout();
      } else warn(left < 60000);
    }, 5000);
    const hub = new HubConnectionBuilder()
      .withUrl(apiRequestBase() + '/pulse', {
        transport: HttpTransportType.LongPolling,
        accessTokenFactory: () => token,
      })
      .withAutomaticReconnect()
      .build();
    hub.on('invalidate', () => void invalidate());
    void hub.start().catch(() => {});
    const events = ['pointerdown', 'keydown', 'wheel'];
    events.forEach((e) => window.addEventListener(e, active));
    return () => {
      clearInterval(timer);
      void hub.stop();
      events.forEach((e) => window.removeEventListener(e, active));
    };
  }, [user.id, user.idleMinutes, initial.seen]);
  return (
    <Load query={catalog}>
      {(data) => (
        <AppContext.Provider value={{ user, catalog: data }}>
          {warning && (
            <div role="alert" className="warningbar">
              {t(
                'Your session will expire soon. Click to stay signed in.',
                'सत्र जल्द समाप्त होगा। लॉगिन रखने के लिए क्लिक करें।',
              )}
            </div>
          )}
          <QueueAgent owner={user.id} />
          <Shell update={update} logout={logout} />
        </AppContext.Provider>
      )}
    </Load>
  );
}
function Shell({ update, logout }: { update: () => void; logout: () => void }) {
  const { user, catalog, can, flags } = useApp(),
    nav = useNavigate(),
    loc = useLocation();
  const key = 'welcome-' + user.id;
  const [dialog, show] = useState(!localStorage[key] ? 'tour' : ''),
    [step, setStep] = useState(0),
    [accountPop, setAccountPop] = useState(false),
    [sideAccount, toggleSideAccount] = useState(false);
  const routes: [string, string, typeof Files, string, React.ReactNode, (keyof Flags)?][] = [
    ['overview', t('Overview', 'अवलोकन'), LayoutDashboard, 'dashboard.view', <Overview />],
    ['records', t('Documents', 'दस्तावेज़'), Files, 'records.view', <Records />],
    ['search', t('File search', 'फ़ाइल खोज'), Search, 'records.view', <Records area="search" />],
    ['batches', t('Batches', 'बैच'), Layers, 'batches.view', <Desk area="batches" />],
    ['capture', t('Capture', 'स्कैन'), ScanLine, 'documents.capture', <Capture />],
    [
      'review',
      t('Verification', 'सत्यापन'),
      ClipboardCheck,
      'verification.view',
      <Records area="review" />,
    ],
    [
      'delivery',
      t('e-Office', 'ई-ऑफिस'),
      Send,
      'delivery.view',
      <Desk area="delivery" />,
      'delivery',
    ],
    [
      'physical',
      t('Record room', 'अभिलेख कक्ष'),
      Warehouse,
      'locations.view|issue.view|custody.manage',
      <Physical />,
      'physical',
    ],
    ['activities', t('Activities', 'गतिविधियाँ'), History, 'audit.view', <Activities />],
    ['reports', t('Reports', 'रिपोर्ट'), ChartColumn, 'reports.view', <Desk area="reports" />],
    [
      'admin',
      t('Administration', 'प्रशासन'),
      Shield,
      'users.view|roles.manage|masters.manage|templates.manage|audit.view|records.import|settings.manage' +
        (flags.physical ? '|employees.manage' : ''),
      <Admin />,
    ],
  ];
  const visible = routes.filter((r) => r[3].split('|').some(can) && (!r[5] || flags[r[5]]));
  const { back, available } = useBack('/' + (visible[0]?.[0] ?? ''));
  const close = () => {
    if (dialog === 'tour') localStorage[key] = '1';
    show('');
  };
  const signOutNow = async () => {
    setAccountPop(false);
    await request('/logout', 'POST');
    logout();
  };
  const menu = (
    <>
      <Brand />
      <nav>
        {visible.map(([path, name, Icon]) => (
          <NavLink key={path} to={'/' + path} onClick={close}>
            <Icon />
            {name}
          </NavLink>
        ))}
      </nav>
      <footer>
        <Button
          variant="ghost"
          onClick={() => {
            setStep(0);
            show('tour');
          }}
        >
          <CircleHelp />
          {t('Workspace tour', 'परिचय')}
        </Button>
        <Button
          variant="ghost"
          className="sidebar-account-btn"
          aria-expanded={sideAccount}
          onClick={() => toggleSideAccount((v) => !v)}
        >
          <Settings />
          <span className="grow">{t('My account', 'मेरा खाता')}</span>
          <ChevronDown size={15} className={sideAccount ? 'rot180' : undefined} />
        </Button>
        {sideAccount && (
          <div
            className="sidebar-submenu"
            role="menu"
            aria-label={t('Account actions', 'खाता कार्य')}
          >
            <Button
              variant="ghost"
              onClick={() => {
                show('account');
                toggleSideAccount(false);
              }}
            >
              <KeyRound size={15} />
              {t('Change password', 'पासवर्ड बदलें')}
            </Button>
            <Action variant="ghost" run={signOutNow}>
              <LogOut size={15} />
              {t('Sign out', 'लॉग आउट')}
            </Action>
          </div>
        )}
      </footer>
    </>
  );
  const tour = [
    [
      t('Find a record', 'अभिलेख खोजें'),
      t(
        'Search by record number, metadata or words inside a document. Open a match to see the original page.',
        'संख्या, मेटाडेटा या दस्तावेज़ के शब्द खोजें। परिणाम खोलकर मूल पृष्ठ देखें।',
      ),
    ],
    [
      t('Follow the work', 'कार्य देखें'),
      t(
        'Use the sidebar for your assigned work. Status labels show what needs attention next.',
        'अपने कार्य के लिए साइडबार देखें। स्थिति से अगला कार्य जानें।',
      ),
    ],
    [
      t('Keep your place', 'अपना स्थान रखें'),
      t(
        'Check the bell for assignments and decisions. Replay this guide from the sidebar.',
        'कार्य और निर्णय घंटी में देखें। परिचय फिर से साइडबार से खोलें।',
      ),
    ],
  ];
  return (
    <div className="shell">
      <aside>{menu}</aside>
      <div className="workspace">
        <div className="top">
          <Button
            aria-label={t('Menu', 'मेनू')}
            className="mobile icon"
            variant="ghost"
            onClick={() => show('menu')}
          >
            <Menu />
          </Button>
          <Button
            className="app-back"
            variant="ghost"
            aria-label={t('Back', 'पीछे जाएँ')}
            title={t('Back', 'पीछे जाएँ')}
            disabled={!available}
            onClick={back}
          >
            <ArrowLeft />
            <span>{t('Back', 'पीछे')}</span>
          </Button>
          {can('records.view') && (
            <form
              className="quick"
              key={loc.pathname + loc.search}
              onSubmit={(e) => {
                e.preventDefault();
                nav(
                  '/search?q=' + encodeURIComponent(String(new FormData(e.currentTarget).get('q'))),
                );
              }}
            >
              <Search />
              <input
                name="q"
                defaultValue={
                  loc.pathname === '/search' ? (new URLSearchParams(loc.search).get('q') ?? '') : ''
                }
                aria-label={t('File search', 'फ़ाइल खोज')}
                placeholder={t('Search all files, text and metadata', 'फ़ाइल, पाठ और मेटाडेटा खोजें')}
              />
            </form>
          )}
          <div className="row">
            <Preferences update={update} />
            <Button
              className="icon relative"
              aria-label={t('Notifications', 'सूचनाएँ')}
              variant="ghost"
              onClick={() => show('notices')}
            >
              <Bell />
              {catalog.notices.length > 0 && <i className="dot" />}
            </Button>
            <Pop.Root open={accountPop} onOpenChange={setAccountPop}>
              <Pop.Trigger asChild>
                <Button variant="ghost" className="account" aria-expanded={accountPop}>
                  <span className="avatar">{user.name.slice(0, 2).toUpperCase()}</span>
                  <span>
                    {user.name}
                    <small>{user.role}</small>
                  </span>
                  <ChevronDown size={14} className="account-caret" />
                </Button>
              </Pop.Trigger>
              <Pop.Portal>
                <Pop.Content align="end" sideOffset={8} className="popover account-pop stack">
                  <div className="account-pop-head">
                    <b>{user.name}</b>
                    <small>{user.role}</small>
                  </div>
                  <div className="account-pop-items">
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setAccountPop(false);
                        show('account');
                      }}
                    >
                      <KeyRound size={15} />
                      {t('Change password', 'पासवर्ड बदलें')}
                    </Button>
                    <Action variant="ghost" run={signOutNow}>
                      <LogOut size={15} />
                      {t('Sign out', 'लॉग आउट')}
                    </Action>
                  </div>
                </Pop.Content>
              </Pop.Portal>
            </Pop.Root>
          </div>
        </div>
        <main key={loc.pathname}>
          <Suspense fallback={<div className="skeleton" />}>
            <Routes>
              <Route
                path="/"
                element={
                  visible.length ? (
                    <Navigate replace to={'/' + visible[0][0]} />
                  ) : (
                    <p>{t('No screens assigned', 'कोई स्क्रीन नहीं')}</p>
                  )
                }
              />
              {can('records.view') && (
                <Route
                  path="/maps/*"
                  element={
                    <Navigate
                      replace
                      to={
                        loc.pathname === '/maps'
                          ? '/records?category=maps'
                          : loc.pathname.replace('/maps/', '/records/') + loc.search
                      }
                    />
                  }
                />
              )}
              {visible.map(([path, , , , el]) => (
                <Route key={path} path={'/' + path + '/*'} element={el} />
              ))}
              <Route path="*" element={<Header title={t('Access unavailable', 'अनुमति नहीं')} />} />
            </Routes>
          </Suspense>
        </main>
      </div>
      {dialog === 'menu' && (
        <Modal title={t('Menu', 'मेनू')} close={close}>
          <div className="drawer">{menu}</div>
        </Modal>
      )}
      {dialog === 'tour' && (
        <Modal title={tour[step][0]} close={close}>
          <div className="stack">
            <span className="glyph">
              <BookOpen />
            </span>
            <p>{tour[step][1]}</p>
            <div className="spread">
              <Button variant="ghost" onClick={close}>
                {t('Skip tour', 'छोड़ें')}
              </Button>
              <span>{step + 1} / 3</span>
              <Button onClick={() => (step === 2 ? close() : setStep(step + 1))}>
                {step === 2 ? t('Finish', 'समाप्त') : t('Next', 'अगला')}
                <ArrowRight />
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {dialog === 'notices' && (
        <Modal title={t('Notifications', 'सूचनाएँ')} close={close}>
          {!catalog.notices.length && <p>{t('You’re up to date.', 'कोई नई सूचना नहीं।')}</p>}
          {catalog.notices.map((n) => (
            <div className="spread" key={n.id}>
              {n.entryId ? (
                <Link onClick={close} to={'/records/' + n.entryId}>
                  {n.message}
                </Link>
              ) : (
                n.message
              )}
              <Action
                aria-label={t('Mark read', 'पढ़ा गया')}
                variant="ghost"
                run={() => save('/notices/' + n.id)}
              >
                <CheckCheck />
              </Action>
            </div>
          ))}
        </Modal>
      )}
      {dialog === 'account' && (
        <Modal title={user.name} close={close}>
          <div className="stack">
            <div className="spread">
              {user.role}
              <Action
                variant="outline"
                run={async () => {
                  await request('/logout', 'POST');
                  logout();
                }}
              >
                <LogOut />
                {t('Sign out', 'लॉग आउट')}
              </Action>
            </div>
            <h3>
              <KeyRound />
              {t('Change password', 'पासवर्ड बदलें')}
            </h3>
            <Password user={user} logout={logout} />
          </div>
        </Modal>
      )}
    </div>
  );
}
type Dashboard = {
  total: number;
  batches: number;
  counts: { status: string; count: number }[];
  queued: number;
  failed: number;
  activity: {
    entryId: number;
    number: string;
    actor: string;
    at: string;
    action: string;
    after: string;
  }[];
};
function Overview() {
  const { can, choices, flags, user } = useApp(),
    q = useRead<Dashboard>('/dashboard', 30000),
    locs = useRead<Locations>('/locations', 60000, flags.physical && can('locations.view')),
    openReceipts = useRead<Page<unknown>>(
      '/receipts?open=true&take=1',
      45000,
      flags.physical && can('issue.view'),
    ),
    deliveries = useRead<{ counts: { status: string; count: number }[] }>(
      '/deliveries?take=1',
      30000,
      flags.delivery && can('delivery.view'),
    ),
    batchList = useRead<
      Page<{
        batch: { id: number; name: string; status: string; priority: string };
        records: number;
        captured: number;
        verified: number;
        pages: number;
      }>
    >('/batches?take=4', 30000, can('batches.view')),
    mapRecords = useRead<Page<unknown>>(
      '/records?category=maps&take=1',
      60000,
      flags.maps && can('records.view'),
    );

  const enabledFeatures = [
    flags.maps && t('A0 Maps', 'A0 मानचित्र'),
    flags.physical && t('Record room', 'अभिलेख कक्ष'),
    flags.barcode && t('Barcodes', 'बारकोड'),
    flags.delivery && 'e-Office',
  ].filter(Boolean) as string[];

  return (
    <>
      <Header
        title={t('Overview', 'अवलोकन')}
        sub={
          <>
            {new Date().toLocaleDateString(t('en-IN', 'hi-IN'), { dateStyle: 'full' })}
            {user.department != null ? '' : ' · ' + t('All departments', 'सभी विभाग')}
          </>
        }
      >
        {can('documents.capture') && (
          <Link className="btn outline" to="/capture">
            <ScanLine />
            {t('Capture studio', 'स्कैन स्टूडियो')}
          </Link>
        )}
        {can('records.create') && (
          <Link className="btn primary" to="/records?new=1">
            <Plus />
            {t('New record', 'नया अभिलेख')}
          </Link>
        )}
      </Header>
      <Load query={q}>
        {(d) => {
          const count = (k: string) => d.counts.find((c) => c.status === k)?.count ?? 0;
          const roomTree = locs.data ? buildRoomTree(locs.data) : null;
          const verifiedTotal = count('Verified') + count('Uploaded') + count('Archived');
          const cards: {
            label: string;
            value: string;
            sub?: string;
            url: string;
            Icon: typeof Files;
            tone: string;
            hoverStats?: [string, React.ReactNode][];
          }[] = [
            {
              label: t('Total records', 'कुल अभिलेख'),
              value: number(d.total),
              sub: `${number(verifiedTotal)} ${t('verified+', 'सत्यापित+')}`,
              url: '/search',
              Icon: Files,
              tone: 'slate',
              hoverStats: [
                [t('Verified', 'सत्यापित'), number(verifiedTotal)],
                [t('Pending verification', 'सत्यापन लंबित'), number(count('Pending Verification'))],
                [t('In progress', 'प्रगति में'), number(count('In Progress'))],
              ],
            },
            {
              label: t('In progress & captured', 'प्रगति पर / स्कैन'),
              value: number(count('In Progress') + count('Captured') + count('Indexed')),
              sub: `${number(count('Indexed'))} ${t('indexed', 'अनुक्रमित')}`,
              url: '/search?status=In+Progress',
              Icon: ScanLine,
              tone: 'blue',
              hoverStats: [
                [t('In progress', 'प्रगति में'), number(count('In Progress'))],
                [t('Captured', 'स्कैन'), number(count('Captured'))],
                [t('Indexed', 'अनुक्रमित'), number(count('Indexed'))],
              ],
            },
            {
              label: t('Pending verification', 'सत्यापन लंबित'),
              value: number(count('Pending Verification')),
              sub:
                count('Rework') + count('Rejected') > 0
                  ? `${number(count('Rework'))} ${t('rework', 'सुधार')}`
                  : t('Ready for review', 'समीक्षा हेतु'),
              url: '/review',
              Icon: ClipboardCheck,
              tone: 'amber',
              hoverStats: [
                [t('Rework', 'सुधार'), number(count('Rework'))],
                [t('Rejected', 'अस्वीकृत'), number(count('Rejected'))],
              ],
            },
            {
              label: t('Active batches', 'सक्रिय बैच'),
              value: number(d.batches),
              sub: t('Scanning queues', 'स्कैन कतार'),
              url: can('batches.view') ? '/batches' : '/search',
              Icon: Layers,
              tone: 'teal',
            },
          ];

          if (flags.delivery) {
            cards.push({
              label: t('e-Office upload pending', 'ई-ऑफिस अपलोड लंबित'),
              value: number(count('Upload Pending')),
              sub: `${number(count('Uploaded'))} ${t('uploaded', 'अपलोड पूर्ण')}`,
              url: can('delivery.view') ? '/delivery' : '/search?status=Upload+Pending',
              Icon: Send,
              tone: 'indigo',
              hoverStats: [
                [t('Uploaded', 'अपलोड पूर्ण'), number(count('Uploaded'))],
                [t('Upload pending', 'अपलोड लंबित'), number(count('Upload Pending'))],
              ],
            });
          }

          if (flags.physical && roomTree) {
            cards.push({
              label: t('Physical shelves', 'भौतिक शेल्फ'),
              value:
                roomTree.totals.capacity > 0
                  ? `${roomTree.totals.pct}%`
                  : number(roomTree.totals.occupied),
              sub:
                roomTree.totals.capacity > 0
                  ? `${number(roomTree.totals.occupied)} / ${number(roomTree.totals.capacity)} ${t('files', 'फ़ाइलें')}`
                  : `${number(roomTree.totals.rooms)} ${t('rooms', 'कक्ष')}`,
              url: '/physical',
              Icon: Warehouse,
              tone: 'emerald',
              hoverStats: [
                [t('Rooms', 'कक्ष'), number(roomTree.totals.rooms)],
                [t('Almirahs', 'अलमारियाँ'), number(roomTree.totals.almirahs)],
                [t('Shelves', 'शेल्फ'), number(roomTree.totals.shelves)],
                ...(roomTree.totals.capacity > 0
                  ? ([[t('Capacity used', 'क्षमता प्रयुक्त'), roomTree.totals.pct + '%']] as [
                      string,
                      React.ReactNode,
                    ][])
                  : []),
              ],
            });
          }

          if (flags.maps && mapRecords.data) {
            cards.push({
              label: t('A0 map records', 'A0 मानचित्र अभिलेख'),
              value: number(mapRecords.data.total),
              sub: t('Oversized sheets', 'बड़े मानचित्र'),
              url: '/search?category=maps',
              Icon: MapIcon,
              tone: 'blue',
            });
          }

          const hasModuleInsights =
            (flags.physical && (roomTree || openReceipts.data)) ||
            (flags.delivery && deliveries.data) ||
            (can('batches.view') && batchList.data);

          return (
            <div className="stack">
              <div className="metrics">
                {cards.map(({ label, value, sub, url, Icon, tone, hoverStats }) => (
                  <MetricCard
                    key={label}
                    label={label}
                    value={value}
                    sub={sub}
                    tone={tone}
                    icon={<Icon size={17} />}
                    to={url}
                    hoverStats={hoverStats}
                  />
                ))}
              </div>

              {hasModuleInsights && (
                <div className="overview-modules">
                  {flags.physical && roomTree && (
                    <section className="card stack compact-card">
                      <div className="spread">
                        <h3>
                          <Warehouse size={16} />
                          {t('Record room storage', 'अभिलेख कक्ष भंडारण')}
                        </h3>
                        <Link to="/physical">{t('Open map', 'मानचित्र')}</Link>
                      </div>
                      <div className="overview-kv-row">
                        <span>
                          <b>{number(roomTree.totals.rooms)}</b> {t('rooms', 'कक्ष')}
                        </span>
                        <span>
                          <b>{number(roomTree.totals.almirahs)}</b> {t('almirahs', 'अलमारियाँ')}
                        </span>
                        <span>
                          <b>{number(roomTree.totals.shelves)}</b> {t('shelves', 'शेल्फ')}
                        </span>
                        {openReceipts.data && (
                          <span>
                            <b>{number(openReceipts.data.total)}</b> {t('open issues', 'जारी रसीदें')}
                          </span>
                        )}
                      </div>
                      <div className="stack" style={{ gap: 5 }}>
                        <div className="spread">
                          <small>
                            {number(roomTree.totals.occupied)}
                            {roomTree.totals.capacity > 0
                              ? ` / ${number(roomTree.totals.capacity)} ${t('approx. capacity', 'अनुमानित क्षमता')}`
                              : ` ${t('files shelved', 'फ़ाइलें रखी')}`}
                          </small>
                          {roomTree.totals.capacity > 0 && <b>{roomTree.totals.pct}%</b>}
                        </div>
                        <progress
                          value={roomTree.totals.capacity > 0 ? roomTree.totals.pct : 0}
                          max={100}
                        />
                      </div>
                    </section>
                  )}

                  {flags.delivery && deliveries.data && (
                    <section className="card stack compact-card">
                      <div className="spread">
                        <h3>
                          <Send size={16} />
                          {t('e-Office dispatch queue', 'ई-ऑफिस वितरण कतार')}
                        </h3>
                        <Link to="/delivery">{t('Manage', 'प्रबंधन')}</Link>
                      </div>
                      <div className="overview-mini-grid">
                        {(['Pending', 'In Progress', 'Succeeded', 'Failed'] as const).map((st) => {
                          const cnt =
                            deliveries.data.counts.find((x) => x.status === st)?.count ?? 0;
                          return (
                            <Link
                              key={st}
                              to={'/delivery?status=' + encodeURIComponent(st)}
                              className={`overview-mini-tile pastel pastel-${statusTone(st)}`}
                            >
                              <small>{st}</small>
                              <strong>{number(cnt)}</strong>
                            </Link>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {can('batches.view') && batchList.data && (
                    <section className="card stack compact-card">
                      <div className="spread">
                        <h3>
                          <Layers size={16} />
                          {t('Recent batches', 'हाल के बैच')}
                        </h3>
                        <Link to="/batches">{t('All batches', 'सभी बैच')}</Link>
                      </div>
                      {batchList.data.items.length ? (
                        <div className="stack" style={{ gap: 8 }}>
                          {batchList.data.items.slice(0, 3).map((b) => (
                            <Link
                              key={b.batch.id}
                              to={'/search?batch=' + b.batch.id}
                              className="overview-batch-line"
                            >
                              <div className="spread">
                                <span>
                                  <b>#{b.batch.id}</b> · {b.batch.name}
                                </span>
                                <small>
                                  {number(b.verified)}/{number(b.records)}{' '}
                                  {t('verified', 'सत्यापित')}
                                </small>
                              </div>
                              <progress value={b.verified} max={b.records || 1} />
                            </Link>
                          ))}
                        </div>
                      ) : (
                        <small>{t('No active batches yet.', 'अभी कोई बैच नहीं है।')}</small>
                      )}
                    </section>
                  )}
                </div>
              )}

              <div className="split">
                <section className="card">
                  <h2>{t('Record lifecycle', 'अभिलेख स्थिति')}</h2>
                  <div className="bars">
                    {choices('Status').map(([code, label]) => (
                      <Link key={code} to={'/search?status=' + code}>
                        <span>{label}</span>
                        <progress value={count(String(code))} max={d.total || 1} />
                        <strong>{number(count(String(code)))}</strong>
                      </Link>
                    ))}
                  </div>
                </section>
                <section className="card">
                  <div className="spread">
                    <h2>{t('Recent activity', 'हाल की गतिविधि')}</h2>
                    {can('audit.view') && <Link to="/activities">{t('Audit log', 'सभी देखें')}</Link>}
                  </div>
                  {d.activity.length ? (
                    d.activity.slice(0, 6).map((e, i) => (
                      <Link key={i} to={'/records/' + e.entryId} className="spread activity">
                        <span>
                          <b>{e.number}</b>
                          <small>
                            {e.actor} · {fmt(e.at)}
                          </small>
                        </span>
                        <Badge value={e.after} />
                      </Link>
                    ))
                  ) : (
                    <div className="empty">
                      <Archive />
                      {t(
                        'Activity will appear after the first record is created.',
                        'पहला अभिलेख बनाने के बाद गतिविधि दिखेगी।',
                      )}
                    </div>
                  )}
                </section>
              </div>
              <div className="card spread compact-card">
                <div className="row">
                  <h3>
                    <ScanLine />
                    {t('Text recognition', 'पाठ पहचान')}
                  </h3>
                  {enabledFeatures.length > 0 && (
                    <small>
                      {t('Enabled:', 'सक्रिय:')} {enabledFeatures.join(' · ')}
                    </small>
                  )}
                </div>
                <div className="row">
                  <span className="badge neutral">
                    {number(d.queued)} {t('processing', 'प्रक्रिया में')}
                  </span>
                  <span className={'badge ' + (d.failed > 0 ? 'danger' : 'success')}>
                    {number(d.failed)} {t('failed', 'विफल')}
                  </span>
                </div>
              </div>
            </div>
          );
        }}
      </Load>
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={cache}>
    <BrowserRouter>
      <App />
      <Toaster richColors position="bottom-right" />
    </BrowserRouter>
  </QueryClientProvider>,
);
