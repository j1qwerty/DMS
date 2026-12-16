import {
  useContext,
  useEffect,
  useMemo,
  useState,
  createContext,
  isValidElement,
  type ButtonHTMLAttributes,
  type FormEvent,
  type ReactNode,
} from 'react';
import { QueryClient, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearchParams, Link } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import * as Pop from '@radix-ui/react-popover';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ChevronsUpDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Columns3,
  Filter,
  FolderOpen,
  LoaderCircle,
  RotateCcw,
  TriangleAlert,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

export { Pop };

export type Flags = { maps: boolean; barcode: boolean; physical: boolean; delivery: boolean };
export type Profile = {
  id: number;
  name: string;
  role: string;
  department: number | null;
  login: string;
  forced: boolean;
  rights: string[];
  flags: Flags;
  idleMinutes: number;
  seen: string;
  minLength: number;
  complex: boolean;
  types: string;
  maxBytes: number;
  retentionDays: number;
  language: string;
};
export type Master = {
  id: number;
  group: string;
  code: string;
  en: string;
  hi: string;
  active: boolean;
  sort: number;
  color: string;
  version: number;
};
export type Person = { id: number; name: string; department: number | null; capture: boolean };
export type Catalog = {
  masters: Master[];
  templates: {
    id: number;
    kind: number;
    affiliation: number | null;
    revision: number;
    schema: string;
    active: boolean;
  }[];
  people: Person[];
  notices: { id: number; message: string; entryId: number | null }[];
};
export type Session = { token: string; profile: Profile };
export type DemoAccount = { login: string; password: string; role: string };
export type Page<T> = { items: T[]; total: number; page: number; take: number };
export type Choice = [string | number, string];
export const cache = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 12000, refetchOnWindowFocus: false } },
});
export let token = '';
const endpointKey = 'fresh-api-endpoint';
const sessionHint = 'fresh.session';
const apiMode = import.meta.env.VITE_API_MODE || 'default';
export const localApi = import.meta.env.VITE_LOCAL_API_URL || 'http://localhost:5299';
export const vpsApi = import.meta.env.VITE_VPS_API_URL || 'https://147.93.155.185:8443';
export let apiBase = localStorage.getItem(endpointKey) || (apiMode === 'vps' ? vpsApi : localApi);
export function apiRequestBase() {
  if (!import.meta.env.DEV) return apiBase;
  if (apiMode === 'vps' && apiBase === vpsApi) return '';
  if (apiMode !== 'vps' && apiBase === localApi) return '';
  return apiBase;
}
export function setApiBase(value: string) {
  apiBase = value.replace(/\/+$/, '');
  localStorage.setItem(endpointKey, apiBase);
  token = '';
  localStorage.removeItem(sessionHint);
  void cache.clear();
}
export async function selectDefaultApi() {
  if (localStorage.getItem(endpointKey) || apiMode === 'local' || apiMode === 'vps') return;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(apiRequestBase() + '/health', { cache: 'no-store' });
      if (localStorage.getItem(endpointKey)) return;
      if (response.ok) {
        apiBase = localApi;
        return;
      }
    } catch {
      /* try local again until the five-second window ends */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!localStorage.getItem(endpointKey)) apiBase = vpsApi;
}
export function setToken(value: string) {
  token = value;
}
let rotating: Promise<Session> | undefined;
export function refresh(): Promise<Session> {
  if (!rotating)
    rotating = request<Session>('/refresh', 'POST', undefined, false)
      .then((s) => {
        setToken(s.token);
        return s;
      })
      .finally(() => {
        rotating = undefined;
      });
  return rotating;
}
export async function request<T = void>(
  path: string,
  method = 'GET',
  body?: unknown,
  retry = true,
  binary = false,
): Promise<T> {
  const raw = body instanceof Blob;
  const response = await fetch(apiRequestBase() + '/api' + path, {
    method,
    headers: {
      'X-Dms': '1',
      'X-Dms-Client': 'web',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined
        ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }
        : {}),
    },
    body: raw ? body : JSON.stringify(body),
    credentials: 'include',
  });
  if (response.status === 401 && retry && token) {
    try {
      await refresh();
    } catch {
      window.dispatchEvent(new Event('signedout'));
      throw Error(t('Session expired', 'सत्र समाप्त'));
    }
    return request<T>(path, method, body, false, binary);
  }
  if (!response.ok) {
    const info = await response.json().catch(() => ({}));
    throw Error(info.detail || info.title || response.statusText || String(response.status));
  }
  if (binary) return (await response.blob()) as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
export function useRead<T>(path: string, ms?: number, enabled = true) {
  return useQuery<T>({
    queryKey: ['api', path],
    queryFn: () => request<T>(path),
    refetchInterval: ms,
    enabled,
  });
}
export function invalidate() {
  return cache.invalidateQueries({ queryKey: ['api'] });
}
export async function save<T = void>(path: string, body?: unknown, method = 'POST') {
  const result = await request<T>(path, method, body);
  void invalidate();
  return result;
}
export async function download(path: string, name: string) {
  const blob = await request<Blob>(path, 'GET', undefined, true, true);
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function t(en: string, hi: string) {
  return document.documentElement.lang === 'hi' ? hi : en;
}
export const fmt = (value: string) =>
  new Date(value).toLocaleString(t('en-IN', 'hi-IN'), { dateStyle: 'medium', timeStyle: 'short' });
export const number = (v: number) => v.toLocaleString(t('en-IN', 'hi-IN'));
export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
export const AppContext = createContext<{ user: Profile; catalog: Catalog }>(null!);
export function useApp() {
  const { user, catalog } = useContext(AppContext);
  const label = (id?: number | null) => {
    const m = catalog.masters.find((m) => m.id === id);
    return m ? t(m.en, m.hi) : '—';
  };
  const person = (id?: number | null) =>
    catalog.people.find((p) => p.id === id)?.name ?? (id ? '#' + id : '—');
  const choices = (group: string): Choice[] =>
    catalog.masters
      .filter((m) => m.group === group && m.active)
      .map((m) => [group === 'Status' ? m.code : m.id, t(m.en, m.hi)]);
  return {
    user,
    catalog,
    label,
    person,
    choices,
    can: (key: string) => user.rights.includes(key),
    flags: user.flags,
  };
}
export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'outline' | 'ghost' | 'danger' | 'soft';
}) {
  return <button type="button" {...props} className={'btn ' + variant + ' ' + className} />;
}
export function Switch({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Button
      variant="ghost"
      className="setting-switch"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      {checked ? t('On', 'चालू') : t('Off', 'बंद')}
      <span aria-hidden="true" />
    </Button>
  );
}
export function Tip({ children }: { children: ReactNode }) {
  return (
    <Pop.Root>
      <Pop.Trigger asChild>
        <Button aria-label={t('Help', 'सहायता')} variant="ghost" className="icon">
          <CircleHelp size={16} />
        </Button>
      </Pop.Trigger>
      <Pop.Portal>
        <Pop.Content className="popover" collisionPadding={12}>
          {children}
        </Pop.Content>
      </Pop.Portal>
    </Pop.Root>
  );
}
export function Header({
  title,
  sub,
  belowActions,
  children,
}: {
  title: ReactNode;
  sub?: ReactNode;
  belowActions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="heading">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="header-actions-col">
        <div className="row">{children}</div>
        {belowActions}
      </div>
    </header>
  );
}
export type PastelTone = 'teal' | 'blue' | 'amber' | 'rose' | 'emerald' | 'indigo' | 'slate';

export function MetricCard({
  label,
  value,
  sub,
  tone = 'slate',
  icon,
  to,
  onClick,
  hoverStats,
  className = '',
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: PastelTone | string;
  icon?: ReactNode;
  to?: string;
  onClick?: () => void;
  hoverStats?: [string, ReactNode][];
  className?: string;
}) {
  const cls = 'card metric pastel pastel-' + tone + (className ? ' ' + className : '');
  const body = (
    <>
      <span className="spread">
        <span className="metric-label">{label}</span>
        {icon}
      </span>
      <div className="spread">
        <strong>{value}</strong>
        {(to || onClick) && <ArrowUpRight size={15} className="metric-go" aria-hidden="true" />}
      </div>
      {sub && <small>{sub}</small>}
      {hoverStats && hoverStats.length > 0 && (
        <span className="metric-hover" aria-hidden="true">
          {hoverStats.map(([k, v]) => (
            <span className="metric-hover-row" key={String(k)}>
              <small>{k}</small>
              <b>{v}</b>
            </span>
          ))}
        </span>
      )}
    </>
  );
  if (to)
    return (
      <Link to={to} className={cls} onClick={onClick}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}

export function statusTone(value: string): PastelTone {
  const v = value.trim().toLowerCase();
  if (['verified', 'uploaded', 'succeeded', 'approved', 'active', 'signed'].includes(v))
    return 'emerald';
  if (
    ['rejected', 'rework', 'failed', 'overdue', 'locked', 'cancelled', 'decommissioned'].includes(v)
  )
    return 'rose';
  if (
    [
      'pending verification',
      'upload pending',
      'pending',
      'ready for review',
      'issued',
      'on hold',
      'restricted',
      'partially returned',
    ].includes(v)
  )
    return 'amber';
  if (['in progress', 'assigned', 'running', 'queued', 'first login', 'maintenance'].includes(v))
    return 'blue';
  if (['captured', 'indexed', 'completed', 'returned', 'available'].includes(v)) return 'teal';
  if (['archived'].includes(v)) return 'indigo';
  return 'slate';
}

export function Badge({ value }: { value: string }) {
  const { catalog } = useApp();
  const def = catalog.masters.find((m) => m.group === 'Status' && m.code === value);
  return (
    <span
      className={
        'badge ' +
        (def?.color ??
          (value === 'Failed' ? 'danger' : value === 'Completed' ? 'success' : 'neutral'))
      }
    >
      {def ? t(def.en, def.hi) : value}
    </span>
  );
}
export function Field({
  label,
  children,
  wide = false,
}: {
  label: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={'field ' + (wide ? 'wide' : '')}>
      {label}
      {children}
    </label>
  );
}
export function Select({
  items,
  placeholder,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { items: Choice[]; placeholder?: string }) {
  return (
    <select {...props}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {items.map(([id, v]) => (
        <option key={id} value={id}>
          {v}
        </option>
      ))}
    </select>
  );
}
export function Modal({
  title,
  close,
  children,
  wide = false,
  dirty = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
  dirty?: boolean;
}) {
  const [edited, set] = useState(false);
  useEffect(() => {
    if (!edited && !dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [edited, dirty]);
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v && (!(edited || dirty) || confirm(t('Discard unsaved changes?', 'बदलाव छोड़ें?'))))
          close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className={'modal ' + (wide ? 'large' : '')}
          onChangeCapture={() => set(true)}
        >
          <div className="spread">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" className="icon" aria-label={t('Close', 'बंद करें')}>
                <X />
              </Button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="error">
      <TriangleAlert size={18} />
      {message(error)}
      {retry && (
        <Button variant="outline" onClick={retry}>
          {t('Retry', 'पुनः प्रयास')}
        </Button>
      )}
    </div>
  );
}
export function Load<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>;
  children: (data: NonNullable<T>) => ReactNode;
}) {
  if (query.isError) return <ErrorBox error={query.error} retry={() => void query.refetch()} />;
  if (query.data == null)
    return (
      <div className="skeleton" role="status">
        {t('Loading…', 'लोड हो रहा है…')}
      </div>
    );
  return children(query.data);
}
export function Form({
  submit,
  children,
  action = t('Save', 'सहेजें'),
  confirmText,
  disabled = false,
}: {
  submit: (data: FormData) => Promise<unknown>;
  children?: ReactNode;
  action?: string;
  confirmText?: string;
  disabled?: boolean;
}) {
  const [busy, set] = useState(false),
    [error, fail] = useState('');
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || (confirmText && !confirm(confirmText))) return;
    const data = new FormData(e.currentTarget);
    set(true);
    fail('');
    try {
      await submit(data);
    } catch (e) {
      fail(message(e));
    } finally {
      set(false);
    }
  }
  return (
    <form onSubmit={send} className="stack">
      {children}
      {error && <ErrorBox error={error} />}
      <div className="row end">
        <Button type="submit" disabled={busy || disabled}>
          {busy && <LoaderCircle className="spin" />}
          {action}
        </Button>
      </div>
    </form>
  );
}
export function Action({
  run,
  ask,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { run: () => Promise<unknown>; ask?: string }) {
  const [busy, set] = useState(false);
  return (
    <Button
      {...props}
      disabled={props.disabled || busy}
      onClick={async () => {
        if (ask && !confirm(ask)) return;
        set(true);
        try {
          await run();
        } catch (e) {
          toast.error(message(e));
        } finally {
          set(false);
        }
      }}
    >
      {busy ? <LoaderCircle className="spin" /> : children}
    </Button>
  );
}
// BrowserRouter assigns an index to each in-app entry. A direct link starts at zero.
export function useBack(home = '/') {
  const nav = useNavigate(),
    { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  const nested = pathname.split('/').filter(Boolean).length > 1;
  let fallback = home;
  if (params.has('ocrTab')) {
    params.delete('ocrTab');
    fallback = pathname + '?' + params;
  } else if (params.has('studio')) {
    params.delete('studio');
    params.delete('sheet');
    fallback = pathname + (params.size ? '?' + params : '');
  } else if (search) fallback = pathname;
  else if (nested) fallback = '/' + pathname.split('/')[1];
  const index = window.history.state?.idx ?? 0;
  return {
    available: index > 0 || fallback !== pathname + search,
    back: () => {
      if (index > 0) nav(-1);
      else if (fallback !== pathname + search) nav(fallback, { replace: true });
    },
  };
}
export function useParamsState() {
  const [params, update] = useSearchParams();
  const nav = useNavigate(),
    loc = useLocation();
  const set = (input: URLSearchParams | Record<string, string>) => {
    const next = new URLSearchParams(input);
    if (next.toString() !== params.toString()) update(next);
  };
  function change(values: Record<string, string | number>, reset = true, replace = false) {
    const next = new URLSearchParams(params);
    if (reset) next.delete('page');
    for (const [k, v] of Object.entries(values))
      if (v === '') next.delete(k);
      else next.set(k, String(v));
    if (next.toString() === params.toString()) return;
    // Closing an editor can pop all of its internal tab/page entries in one step.
    const panels = { ...loc.state?.panels } as Record<string, number>;
    for (const name of ['new', 'studio', 'ocrTab']) {
      if (!next.has(name)) delete panels[name];
      else if (!params.has(name)) panels[name] = window.history.state?.idx ?? 0;
    }
    update(next, { replace, state: { panels } });
  }
  function dismiss(name: string, extra: Record<string, string | number> = {}) {
    const origin = loc.state?.panels?.[name];
    const distance = (window.history.state?.idx ?? 0) - origin;
    if (Number.isInteger(origin) && distance > 0) nav(-distance);
    else change({ [name]: '', ...extra }, false, true);
  }
  return { params, change, set, dismiss, url: '?' + params.toString() };
}
export type ColumnOpts<T> = {
  sortValue?: (item: T) => string | number;
  filterValue?: (item: T) => string;
  sortable?: boolean;
  filterable?: boolean;
};

export type Column<T> = [string, (item: T) => ReactNode, ColumnOpts<T>?];

function extractNodeText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).filter(Boolean).join(' ');
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode };
    return extractNodeText(props.children);
  }
  return '';
}

export function DataTable<T>({
  columns,
  rows,
  page,
  empty,
  select,
  selected,
  identify,
  initiallyHidden = [],
  className = '',
}: {
  initiallyHidden?: string[];
  className?: string;
  columns: Column<T>[];
  rows: T[];
  page?: Omit<Page<T>, 'items'>;
  empty?: string;
  select?: (v: number[]) => void;
  selected?: number[];
  identify?: (r: T) => number;
}) {
  const [hidden, hide] = useState<string[]>(initiallyHidden);
  const [sort, setSort] = useState<{ col: string; dir: 'asc' | 'desc' } | null>(null);
  const [colFilters, setColFilters] = useState<Record<string, { value: string; exact?: boolean }>>(
    {},
  );
  const { change } = useParamsState();
  const shown = columns.filter(([label]) => !hidden.includes(label));

  const cellTextMap = useMemo(() => {
    const map = new Map<T, Record<string, string>>();
    for (const r of rows) {
      const entry: Record<string, string> = {};
      for (const [label, render, opts] of columns) {
        if (!label) continue;
        entry[label] = (opts?.filterValue ? opts.filterValue(r) : extractNodeText(render(r)))
          .replace(/\s+/g, ' ')
          .trim();
      }
      map.set(r, entry);
    }
    return map;
  }, [rows, columns]);

  const activeFilterEntries = Object.entries(colFilters).filter(([, f]) => f.value.trim() !== '');

  const processedRows = useMemo(() => {
    let list = rows;
    if (activeFilterEntries.length > 0) {
      list = list.filter((r) => {
        const entry = cellTextMap.get(r);
        return activeFilterEntries.every(([col, f]) => {
          const text = (entry?.[col] ?? '').toLowerCase();
          const needle = f.value.trim().toLowerCase();
          return f.exact ? text === needle : text.includes(needle);
        });
      });
    }
    if (sort) {
      const colDef = columns.find(([l]) => l === sort.col);
      if (colDef) {
        const [colLabel, , opts] = colDef;
        const factor = sort.dir === 'asc' ? 1 : -1;
        list = [...list].sort((a, b) => {
          const av = opts?.sortValue ? opts.sortValue(a) : (cellTextMap.get(a)?.[colLabel] ?? '');
          const bv = opts?.sortValue ? opts.sortValue(b) : (cellTextMap.get(b)?.[colLabel] ?? '');
          if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * factor;
          return (
            String(av).localeCompare(String(bv), undefined, {
              numeric: true,
              sensitivity: 'base',
            }) * factor
          );
        });
      }
    }
    return list;
  }, [rows, activeFilterEntries, sort, columns, cellTextMap]);

  const toggle = (values: number[], on: boolean) =>
    select?.(
      on
        ? [...new Set([...(selected ?? []), ...values])]
        : (selected ?? []).filter((v) => !values.includes(v)),
    );
  const ids = processedRows.map((r, i) => identify?.(r) ?? i);
  const hasTableControls = activeFilterEntries.length > 0;

  return (
    <div className={'tablewrap ' + className}>
      {hasTableControls && (
        <div className="spread table-active-bar">
          <div className="row">
            {activeFilterEntries.map(([col, f]) => (
              <button
                type="button"
                key={col}
                className="badge warning table-filter-chip"
                onClick={() =>
                  setColFilters((prev) => {
                    const next = { ...prev };
                    delete next[col];
                    return next;
                  })
                }
              >
                {col}: {f.value} <X size={12} />
              </button>
            ))}
            <small className="table-count">
              {number(processedRows.length)} / {number(rows.length)} {t('shown', 'दिख रहे हैं')}
            </small>
          </div>
          <Button
            variant="ghost"
            onClick={() => {
              setSort(null);
              setColFilters({});
            }}
            title={t('Clear sort and filters', 'क्रम व फ़िल्टर हटाएँ')}
          >
            <RotateCcw size={13} />
          </Button>
        </div>
      )}
      {rows.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {select && (
                  <th>
                    <input
                      type="checkbox"
                      aria-label={t('Select page', 'पृष्ठ चुनें')}
                      checked={ids.length > 0 && ids.every((id) => selected?.includes(id))}
                      onChange={(e) => toggle(ids, e.target.checked)}
                    />
                  </th>
                )}
                {shown.map(([label, , opts]) => {
                  if (!label) return <th key={label} />;
                  const canSort = opts?.sortable !== false;
                  const canFilter = opts?.filterable !== false;
                  const isSorted = sort?.col === label;
                  const filterState = colFilters[label];
                  const isFiltered = Boolean(filterState?.value.trim());
                  const distinctValues = canFilter
                    ? Array.from(
                        new Set(
                          rows
                            .map((r) => cellTextMap.get(r)?.[label] ?? '')
                            .filter((v) => v && v !== '—' && v.length <= 42),
                        ),
                      ).slice(0, 12)
                    : [];
                  // Numbers and dates read better newest/largest first: first click sorts
                  // those columns descending, everything else ascends from A→Z.
                  const numericColumn =
                    canSort && rows.length > 0 && rows.some((r) => opts?.sortValue?.(r) != null)
                      ? rows.every((r) => {
                          const v = opts?.sortValue?.(r);
                          return v == null || typeof v === 'number';
                        })
                      : false;
                  const firstDir: 'asc' | 'desc' = numericColumn ? 'desc' : 'asc';
                  const cycleSort = () => {
                    if (!isSorted) setSort({ col: label, dir: firstDir });
                    else if (sort.dir === 'asc') setSort({ col: label, dir: 'desc' });
                    else setSort(null);
                  };
                  return (
                    <th
                      key={label}
                      aria-sort={
                        isSorted ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
                      }
                    >
                      {canSort || canFilter ? (
                        <span className="th-head">
                          {canSort ? (
                            <button
                              type="button"
                              className={'th-btn' + (isSorted ? ' active' : '')}
                              onClick={cycleSort}
                              title={
                                isSorted
                                  ? sort.dir === 'asc'
                                    ? t('Sorted A→Z · click for Z→A', 'क्रम A→Z · Z→A हेतु क्लिक करें')
                                    : t('Sorted Z→A · click to reset', 'क्रम Z→A · रीसेट हेतु क्लिक करें')
                                  : t('Sort by ', 'क्रम लगाएँ ') + label
                              }
                            >
                              <span>{label}</span>
                              {isSorted ? (
                                sort.dir === 'asc' ? (
                                  <ArrowUp size={13} />
                                ) : (
                                  <ArrowDown size={13} />
                                )
                              ) : (
                                <ChevronsUpDown size={12} className="th-muted-icon" />
                              )}
                            </button>
                          ) : (
                            <span className="th-label">{label}</span>
                          )}
                          {canFilter && (
                            <Pop.Root>
                              <Pop.Trigger asChild>
                                <button
                                  type="button"
                                  className={'th-filter-btn' + (isFiltered ? ' active' : '')}
                                  aria-label={t('Filter ', 'फ़िल्टर ') + label}
                                  title={t('Filter ', 'फ़िल्टर ') + label}
                                >
                                  <Filter size={12} />
                                </button>
                              </Pop.Trigger>
                              <Pop.Portal>
                                <Pop.Content
                                  align="start"
                                  sideOffset={6}
                                  className="popover th-menu stack"
                                  collisionPadding={12}
                                >
                                  <div className="spread">
                                    <strong>{label}</strong>
                                    {isFiltered && (
                                      <Button
                                        variant="ghost"
                                        onClick={() =>
                                          setColFilters((prev) => {
                                            const next = { ...prev };
                                            delete next[label];
                                            return next;
                                          })
                                        }
                                      >
                                        {t('Clear', 'साफ')}
                                      </Button>
                                    )}
                                  </div>
                                  <div className="stack" style={{ gap: 8 }}>
                                    <input
                                      aria-label={t('Filter ', 'फ़िल्टर ') + label}
                                      placeholder={t('Filter values…', 'मान खोजें…')}
                                      value={filterState?.value ?? ''}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setColFilters((prev) => {
                                          if (!val) {
                                            const next = { ...prev };
                                            delete next[label];
                                            return next;
                                          }
                                          return { ...prev, [label]: { value: val, exact: false } };
                                        });
                                      }}
                                    />
                                    {distinctValues.length > 1 && (
                                      <div className="th-values">
                                        {distinctValues.map((val) => {
                                          const picked =
                                            filterState?.exact &&
                                            filterState.value.toLowerCase() === val.toLowerCase();
                                          return (
                                            <button
                                              type="button"
                                              key={val}
                                              className={'th-val-chip' + (picked ? ' active' : '')}
                                              onClick={() =>
                                                setColFilters((prev) => {
                                                  if (picked) {
                                                    const next = { ...prev };
                                                    delete next[label];
                                                    return next;
                                                  }
                                                  return {
                                                    ...prev,
                                                    [label]: { value: val, exact: true },
                                                  };
                                                })
                                              }
                                            >
                                              {val}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                </Pop.Content>
                              </Pop.Portal>
                            </Pop.Root>
                          )}
                        </span>
                      ) : (
                        label
                      )}
                    </th>
                  );
                })}
                <th>
                  <Pop.Root>
                    <Pop.Trigger asChild>
                      <Button variant="ghost" className="icon" aria-label={t('Columns', 'कॉलम')}>
                        <Columns3 />
                      </Button>
                    </Pop.Trigger>
                    <Pop.Portal>
                      <Pop.Content className="popover stack" collisionPadding={10}>
                        {columns
                          .filter(([c]) => c)
                          .map(([c]) => (
                            <label className="row" key={c}>
                              <input
                                type="checkbox"
                                checked={!hidden.includes(c)}
                                onChange={(e) =>
                                  hide(
                                    e.target.checked
                                      ? hidden.filter((v) => v !== c)
                                      : [...hidden, c],
                                  )
                                }
                              />
                              {c}
                            </label>
                          ))}
                      </Pop.Content>
                    </Pop.Portal>
                  </Pop.Root>
                </th>
              </tr>
            </thead>
            <tbody>
              {processedRows.length ? (
                processedRows.map((r, i) => (
                  <tr key={ids[i]}>
                    {select && (
                      <td>
                        <input
                          type="checkbox"
                          checked={selected?.includes(ids[i]) ?? false}
                          aria-label={String(ids[i])}
                          onChange={(e) => toggle([ids[i]], e.target.checked)}
                        />
                      </td>
                    )}
                    {shown.map(([c, render]) => (
                      <td key={c}>{render(r)}</td>
                    ))}
                    <td />
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={shown.length + (select ? 2 : 1)}>
                    <div className="empty">
                      <Filter />
                      {t('No rows match the column filters.', 'कॉलम फ़िल्टर से कोई पंक्ति मेल नहीं खाई।')}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty">
          <FolderOpen />
          {empty ?? t('Nothing here yet. Try a different filter.', 'कोई परिणाम नहीं। फ़िल्टर बदलें।')}
        </div>
      )}
      {page && (
        <footer className="spread pager">
          <span>
            {page.total
              ? number((page.page - 1) * page.take + 1) +
                '–' +
                number(Math.min(page.page * page.take, page.total))
              : 0}{' '}
            / {number(page.total)}
          </span>
          <div className="row">
            <Select
              aria-label={t('Rows per page', 'प्रति पृष्ठ')}
              value={page.take}
              items={[10, 20, 50, 100].map((n) => [n, String(n)])}
              onChange={(e) => change({ take: e.target.value })}
            />
            <Button
              aria-label={t('Previous', 'पिछला')}
              className="icon"
              variant="outline"
              disabled={page.page <= 1}
              onClick={() =>
                change(
                  {
                    page: page.page - 1,
                    ...('before' in page ? { before: String(page.before) } : {}),
                  },
                  false,
                )
              }
            >
              <ChevronLeft />
            </Button>
            <Button
              aria-label={t('Next', 'अगला')}
              className="icon"
              variant="outline"
              disabled={page.page * page.take >= page.total}
              onClick={() =>
                change(
                  {
                    page: page.page + 1,
                    ...('before' in page ? { before: String(page.before) } : {}),
                  },
                  false,
                )
              }
            >
              <ChevronRight />
            </Button>
          </div>
        </footer>
      )}
    </div>
  );
}
export function Timeline({
  events,
}: {
  events: {
    actor: string;
    action: string;
    at: string;
    note?: string;
    reason?: string;
    before?: string;
    after?: string;
    revision?: number;
  }[];
}) {
  return (
    <ol className="timeline">
      {events.map((e, i) => {
        const remark = (e.note || e.reason || '').trim();
        return (
          <li key={i}>
            <div className="timeline-head">
              <div>
                <strong>{e.actor}</strong> · <span className="timeline-action">{e.action}</span>{' '}
                {e.revision ? <small className="timeline-rev">v{e.revision}</small> : null}
              </div>
              <div className="row timeline-badges">
                {e.before && e.after && e.before !== e.after ? (
                  <>
                    <Badge value={e.before} />
                    <span className="timeline-arrow" aria-hidden="true">
                      →
                    </span>
                    <Badge value={e.after} />
                  </>
                ) : (
                  e.after && <Badge value={e.after} />
                )}
              </div>
            </div>
            {remark ? (
              <p className="timeline-remark">
                <small>{t('Remark', 'टिप्पणी')}</small>
                {remark}
              </p>
            ) : null}
            <small>{fmt(e.at)}</small>
          </li>
        );
      })}
    </ol>
  );
}
export function History({ area, id }: { area: string; id: number }) {
  const q = useRead<React.ComponentProps<typeof Timeline>['events']>('/history/' + area + '/' + id);
  return <Load query={q}>{(events) => <Timeline events={events} />}</Load>;
}
