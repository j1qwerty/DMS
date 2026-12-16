import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Building2,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  Grid2x2,
  Layers,
  LayoutList,
  MapPin,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Warehouse,
} from 'lucide-react';
import { toast } from 'sonner';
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
  message,
  number,
  save,
  statusTone,
  t,
  useApp,
  useParamsState,
  useRead,
  type Page,
} from './core';
import {
  buildRoomTree,
  formatPlaceSummary,
  occupancyTier,
  packPlaceMeta,
  parsePlaceMeta,
  type Locations,
  type Place,
  type RoomNode,
} from './roomLayout';

export type { Locations, Place };

export function path(rows: Locations, place: Place): string {
  const parent = rows.find((x) => x.place.id === place.parent);
  return (parent ? path(rows, parent.place) + ' / ' : '') + place.name;
}

type PlaceDraft = Partial<Place> & {
  level: number;
};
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

function OccupancyBar({
  occupied,
  capacity,
  pct,
  compact = false,
}: {
  occupied: number;
  capacity: number;
  pct: number;
  compact?: boolean;
}) {
  const tier = occupancyTier(pct, capacity);
  return (
    <div className={compact ? 'occ-wrap compact' : 'occ-wrap'}>
      <div className="spread occ-meta">
        <span>
          <strong>{number(occupied)}</strong>
          {capacity > 0 ? (
            <>
              {' '}
              / {number(capacity)} <small>{t('approx.', 'अनुमानित')}</small>
            </>
          ) : (
            <small>{t('files · capacity unset', 'फ़ाइलें · क्षमता सेट नहीं')}</small>
          )}
        </span>
        {capacity > 0 && <strong className={'occ-pct ' + tier}>{pct}%</strong>}
      </div>
      <div
        className="occ-track"
        role="progressbar"
        aria-valuenow={capacity > 0 ? pct : 0}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={'occ-fill ' + tier}
          style={{ width: `${capacity > 0 ? Math.max(pct, occupied > 0 ? 4 : 0) : 0}%` }}
        />
      </div>
    </div>
  );
}

function SpinePreview({ node }: { node: RoomNode }) {
  const almirahs = node.children.flatMap((sec) => sec.children);
  if (!almirahs.length) {
    return (
      <div className="room-spines empty-spines">
        <small>{t('No almirahs added yet', 'अभी कोई अलमारी नहीं जोड़ी गई')}</small>
      </div>
    );
  }
  return (
    <div className="room-spines" aria-hidden="true">
      {almirahs.slice(0, 12).map((alm) => {
        const tier = occupancyTier(alm.pct, alm.capacity);
        const h = alm.capacity > 0 ? Math.max(22, alm.pct) : alm.occupied > 0 ? 35 : 16;
        return (
          <div key={alm.place.id} className="room-spine-col" title={alm.place.name}>
            <div className={'room-spine-bar ' + tier} style={{ height: `${h}%` }} />
          </div>
        );
      })}
      {almirahs.length > 12 && <small>+{almirahs.length - 12}</small>}
    </div>
  );
}

function LocationsPage() {
  const { can, choices, label } = useApp(),
    { params, change } = useParamsState(),
    q = useRead<Locations>('/locations');
  const [item, setItem] = useState<PlaceDraft>();
  const [removing, setRemoving] = useState<RoomNode>();
  const [view, setView] = useState<'visual' | 'table'>('visual');
  const [showFilters, setShowFilters] = useState(true);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(null);
  const [selectedAlmirahId, setSelectedAlmirahId] = useState<number | null>(null);

  const levelNames = [
    t('Room', 'कक्ष'),
    t('Section', 'अनुभाग'),
    t('Almirah', 'अलमारी'),
    t('Shelf', 'शेल्फ'),
  ];
  const canManage = can('locations.manage');
  const roomParam = Number(params.get('room')) || 0;

  return (
    <div className="stack">
      <Load query={q}>
        {(rows) => {
          const filteredRows = rows.filter((r) => {
            if (deptFilter && String(r.place.department) !== deptFilter) return false;
            return true;
          });
          const tree = buildRoomTree(filteredRows);
          const openRoom = roomParam ? tree.rooms.find((r) => r.place.id === roomParam) : undefined;
          const matchesQuery = (text: string) =>
            !search.trim() || text.toLowerCase().includes(search.trim().toLowerCase());

          const visibleRooms = tree.rooms.filter(
            (r) =>
              matchesQuery(r.place.name) ||
              matchesQuery(r.meta.code) ||
              matchesQuery(r.meta.building) ||
              matchesQuery(r.meta.note),
          );

          const activeSection = openRoom
            ? (openRoom.children.find((s) => s.place.id === selectedSectionId) ?? null)
            : null;
          const roomAlmirahs = openRoom
            ? (activeSection ? [activeSection] : openRoom.children).flatMap((sec) =>
                sec.children.map((alm) => ({ sec, alm })),
              )
            : [];
          const activeAlmirahPair =
            roomAlmirahs.find((x) => x.alm.place.id === selectedAlmirahId) ?? roomAlmirahs[0];

          const closeRoom = () => {
            setSelectedSectionId(null);
            setSelectedAlmirahId(null);
            change({ room: '' }, false);
          };

          const openNewChild = (parent: Place) => {
            setItem({
              level: parent.level + 1,
              parent: parent.id,
              department: parent.department,
              state: 'Active',
            });
          };

          const startDelete = (node: RoomNode) => {
            setRemoving(node);
          };

          return (
            <>
              <div className="card rr-toolbar">
                {showFilters ? (
                  <div className="row grow">
                    <div className="rr-search-box">
                      <Search size={16} />
                      <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder={t('Filter rooms, codes, shelves…', 'कक्ष, कोड, शेल्फ खोजें…')}
                        aria-label={t('Filter locations', 'स्थान खोजें')}
                      />
                    </div>
                    <Select
                      aria-label={t('Department', 'विभाग')}
                      items={choices('Department')}
                      placeholder={t('All departments', 'सभी विभाग')}
                      value={deptFilter}
                      onChange={(e) => setDeptFilter(e.target.value)}
                    />
                  </div>
                ) : (
                  <small>
                    {search || deptFilter
                      ? t('Filters active', 'फ़िल्टर सक्रिय')
                      : t('Filters hidden', 'फ़िल्टर छुपे')}
                  </small>
                )}
                <div className="row">
                  <Button
                    variant={showFilters ? 'soft' : 'outline'}
                    aria-expanded={showFilters}
                    onClick={() => setShowFilters((v) => !v)}
                  >
                    <SlidersHorizontal size={15} />
                    {showFilters ? t('Hide filters', 'फ़िल्टर छुपाएँ') : t('Show filters', 'फ़िल्टर दिखाएँ')}
                  </Button>
                  <div className="tabs tabs-compact" role="tablist" aria-label={t('View mode', 'दृश्य')}>
                    <button
                      role="tab"
                      aria-selected={view === 'visual'}
                      className={view === 'visual' ? 'active' : ''}
                      onClick={() => setView('visual')}
                    >
                      <Grid2x2 size={15} />
                      {t('Visual layout', 'दृश्य लेआउट')}
                    </button>
                    <button
                      role="tab"
                      aria-selected={view === 'table'}
                      className={view === 'table' ? 'active' : ''}
                      onClick={() => setView('table')}
                    >
                      <LayoutList size={15} />
                      {t('Hierarchy table', 'सूची तालिका')}
                    </button>
                  </div>
                  {canManage && (
                    <Button onClick={() => setItem({ level: 0, state: 'Active' })}>
                      <Plus size={16} />
                      {t('Add room', 'नया कक्ष')}
                    </Button>
                  )}
                </div>
              </div>

              {!openRoom && (
                <div className="metrics">
                  <div className="card metric pastel pastel-teal">
                    <span className="spread">
                      <span className="metric-label">{t('Record rooms', 'अभिलेख कक्ष')}</span>
                      <Warehouse size={17} />
                    </span>
                    <strong>{number(tree.totals.rooms)}</strong>
                  </div>
                  <div className="card metric pastel pastel-blue">
                    <span className="spread">
                      <span className="metric-label">{t('Sections · Almirahs', 'अनुभाग · अलमारियाँ')}</span>
                      <Layers size={17} />
                    </span>
                    <strong>
                      {number(tree.totals.sections)} · {number(tree.totals.almirahs)}
                    </strong>
                  </div>
                  <div className="card metric pastel pastel-indigo">
                    <span className="spread">
                      <span className="metric-label">{t('Shelves / Racks', 'शेल्फ / रैक')}</span>
                      <MapPin size={17} />
                    </span>
                    <strong>{number(tree.totals.shelves)}</strong>
                  </div>
                  <div className="card metric pastel pastel-emerald">
                    <span className="spread">
                      <span className="metric-label">
                        {tree.totals.capacity > 0
                          ? t('Stored / approx. capacity', 'संग्रहीत / अनुमानित क्षमता')
                          : t('Stored files', 'संग्रहीत फ़ाइलें')}
                      </span>
                      <FolderOpen size={17} />
                    </span>
                    <div className="spread">
                      <strong>
                        {number(tree.totals.occupied)}
                        {tree.totals.capacity > 0 ? ` / ${number(tree.totals.capacity)}` : ''}
                      </strong>
                      {tree.totals.capacity > 0 && <span className="badge success">{tree.totals.pct}%</span>}
                    </div>
                  </div>
                </div>
              )}

              {view === 'table' ? (
                <DataTable
                  rows={filteredRows.filter(
                    (r) =>
                      matchesQuery(path(rows, r.place)) ||
                      matchesQuery(parsePlaceMeta(r.place).code) ||
                      matchesQuery(formatPlaceSummary(r.place)),
                  )}
                  columns={[
                    [
                      t('Location', 'स्थान'),
                      (r) => {
                        const meta = parsePlaceMeta(r.place);
                        return (
                          <div className="rr-table-loc" style={{ paddingLeft: `${r.place.level * 14}px` }}>
                            <div className="row">
                              {meta.code && <code className="rr-code">{meta.code}</code>}
                              <b>{path(rows, r.place)}</b>
                            </div>
                            <small>
                              {levelNames[r.place.level]} · {label(r.place.department)}
                            </small>
                          </div>
                        );
                      },
                    ],
                    [
                      t('Layout & details', 'विन्यास व विवरण'),
                      (r) => formatPlaceSummary(r.place) || '—',
                    ],
                    [t('Status', 'स्थिति'), (r) => <Badge value={r.place.state} />],
                    [
                      t('Occupancy / Capacity', 'भराव / क्षमता'),
                      (r) => {
                        const node = tree.byId.get(r.place.id);
                        const occ = node?.occupied ?? r.count;
                        const cap = node?.capacity ?? 0;
                        return (
                          <div className="rr-table-occ">
                            {r.place.level === 3 ? (
                              <Link to={'/search?shelf=' + r.place.id}>
                                <strong>{number(occ)}</strong> {t('files', 'फ़ाइलें')}
                              </Link>
                            ) : (
                              <span>
                                <strong>{number(occ)}</strong> {t('files', 'फ़ाइलें')}
                              </span>
                            )}
                            <small>
                              {cap > 0
                                ? `${t('Cap', 'क्षमता')} ~${number(cap)} (${node?.pct ?? 0}%)`
                                : t('Capacity unset', 'क्षमता सेट नहीं')}
                            </small>
                          </div>
                        );
                      },
                      { sortValue: (r) => tree.byId.get(r.place.id)?.occupied ?? r.count },
                    ],
                    [
                      t('Actions', 'कार्य'),
                      (r) => {
                        const p = r.place;
                        const node = tree.byId.get(p.id);
                        return (
                          <div className="row">
                            {p.level === 0 && (
                              <Button
                                variant="soft"
                                onClick={() => {
                                  setView('visual');
                                  change({ room: String(p.id) }, false);
                                }}
                              >
                                {t('Open', 'खोलें')}
                              </Button>
                            )}
                            {canManage && (
                              <>
                                <Button variant="outline" onClick={() => setItem(p)}>
                                  <Pencil size={14} />
                                  {t('Edit', 'संपादित')}
                                </Button>
                                {p.level < 3 && p.state === 'Active' && (
                                  <Button variant="soft" onClick={() => openNewChild(p)}>
                                    <Plus size={14} />
                                    {levelNames[p.level + 1]}
                                  </Button>
                                )}
                                {node && (
                                  <Button
                                    variant="ghost"
                                    aria-label={t('Delete', 'हटाएँ')}
                                    onClick={() => startDelete(node)}
                                  >
                                    <Trash2 size={15} />
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        );
                      },
                    ],
                  ]}
                />
              ) : openRoom ? (
                <div className="stack">
                  <section className="card stack rr-room-header">
                    <div className="spread">
                      <div className="row">
                        <Button variant="outline" onClick={closeRoom}>
                          <ArrowLeft size={16} />
                          {t('All rooms', 'सभी कक्ष')}
                        </Button>
                        <div className="row rr-breadcrumb" aria-label={t('Breadcrumb', 'पथ')}>
                          <span>{t('Record rooms', 'अभिलेख कक्ष')}</span>
                          <ChevronRight size={14} />
                          <strong>{openRoom.place.name}</strong>
                          {openRoom.meta.code && <code className="rr-code">{openRoom.meta.code}</code>}
                          <Badge value={openRoom.place.state} />
                        </div>
                      </div>
                      {canManage && (
                        <div className="row">
                          {openRoom.place.state === 'Active' && (
                            <Button onClick={() => openNewChild(openRoom.place)}>
                              <Plus size={16} />
                              {t('Add section', 'अनुभाग जोड़ें')}
                            </Button>
                          )}
                          <Button variant="outline" onClick={() => setItem(openRoom.place)}>
                            <Pencil size={15} />
                            {t('Edit room', 'कक्ष संपादित')}
                          </Button>
                          <Button variant="ghost" onClick={() => startDelete(openRoom)}>
                            <Trash2 size={15} />
                            {t('Delete', 'हटाएँ')}
                          </Button>
                        </div>
                      )}
                    </div>
                    <div className="rr-room-sub">
                      <span>
                        <Building2 size={15} />
                        {label(openRoom.place.department)}
                        {formatPlaceSummary(openRoom.place)
                          ? ' · ' + formatPlaceSummary(openRoom.place)
                          : ''}
                      </span>
                    </div>
                    <OccupancyBar
                      occupied={openRoom.occupied}
                      capacity={openRoom.capacity}
                      pct={openRoom.pct}
                    />
                  </section>

                  <section className="card stack">
                    <div className="spread">
                      <div>
                        <h2>{t('Sections in this room', 'इस कक्ष के अनुभाग')}</h2>
                        <small>
                          {t(
                            'Select a section to focus its almirahs on the floor map.',
                            'मानचित्र पर अलमारियाँ देखने के लिए अनुभाग चुनें।',
                          )}
                        </small>
                      </div>
                      {canManage && openRoom.place.state === 'Active' && (
                        <Button variant="soft" onClick={() => openNewChild(openRoom.place)}>
                          <Plus size={15} />
                          {t('Add section', 'अनुभाग जोड़ें')}
                        </Button>
                      )}
                    </div>

                    {openRoom.children.length === 0 ? (
                      <div className="empty">
                        <Layers />
                        {t(
                          'No sections yet. Create a section to organize almirahs inside this room.',
                          'अभी कोई अनुभाग नहीं है। अलमारियाँ व्यवस्थित करने के लिए अनुभाग बनाएँ।',
                        )}
                      </div>
                    ) : (
                      <div className="rr-sections-grid">
                        <button
                          type="button"
                          className={'rr-section-card ' + (!activeSection ? 'active' : '')}
                          onClick={() => {
                            setSelectedSectionId(null);
                            setSelectedAlmirahId(null);
                          }}
                        >
                          <div className="spread">
                            <strong>{t('All sections', 'सभी अनुभाग')}</strong>
                            <span className="badge neutral">{openRoom.children.length}</span>
                          </div>
                          <small>
                            {number(openRoom.almirahsCount)} {t('almirahs', 'अलमारियाँ')} ·{' '}
                            {number(openRoom.shelvesCount)} {t('shelves', 'शेल्फ')}
                          </small>
                          <OccupancyBar
                            compact
                            occupied={openRoom.occupied}
                            capacity={openRoom.capacity}
                            pct={openRoom.pct}
                          />
                        </button>
                        {openRoom.children.map((sec) => {
                          const selected = activeSection?.place.id === sec.place.id;
                          return (
                            <div
                              key={sec.place.id}
                              className={'rr-section-card ' + (selected ? 'active' : '')}
                            >
                              <button
                                type="button"
                                className="rr-section-hit"
                                onClick={() => {
                                  setSelectedSectionId(sec.place.id);
                                  setSelectedAlmirahId(sec.children[0]?.place.id ?? null);
                                }}
                              >
                                <div className="spread">
                                  <span className="row">
                                    {sec.meta.code && <code className="rr-code">{sec.meta.code}</code>}
                                    <strong>{sec.place.name}</strong>
                                  </span>
                                  <Badge value={sec.place.state} />
                                </div>
                                <small>
                                  {number(sec.almirahsCount)} {t('almirahs', 'अलमारियाँ')} ·{' '}
                                  {number(sec.shelvesCount)} {t('shelves', 'शेल्फ')}
                                </small>
                                <OccupancyBar
                                  compact
                                  occupied={sec.occupied}
                                  capacity={sec.capacity}
                                  pct={sec.pct}
                                />
                              </button>
                              {canManage && (
                                <div className="row rr-card-actions">
                                  {sec.place.state === 'Active' && (
                                    <Button variant="soft" onClick={() => openNewChild(sec.place)}>
                                      <Plus size={14} />
                                      {t('Almirah', 'अलमारी')}
                                    </Button>
                                  )}
                                  <Button variant="outline" onClick={() => setItem(sec.place)}>
                                    <Pencil size={14} />
                                  </Button>
                                  <Button variant="ghost" onClick={() => startDelete(sec)}>
                                    <Trash2 size={14} />
                                  </Button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <div className="rr-workspace-grid">
                    <section className="card stack">
                      <div className="spread">
                        <div>
                          <h2>{t('Floor map · Almirahs', 'फ्लोर मैप · अलमारियाँ')}</h2>
                          <small>
                            {t(
                              'Click an almirah cabinet to inspect and manage its shelves.',
                              'शेल्फ देखने व प्रबंधित करने के लिए अलमारी पर क्लिक करें।',
                            )}
                          </small>
                        </div>
                        {canManage && activeSection && activeSection.place.state === 'Active' && (
                          <Button variant="soft" onClick={() => openNewChild(activeSection.place)}>
                            <Plus size={15} />
                            {t('Add almirah', 'अलमारी जोड़ें')}
                          </Button>
                        )}
                      </div>

                      {roomAlmirahs.length === 0 ? (
                        <div className="empty">
                          <Warehouse />
                          {openRoom.children.length === 0
                            ? t('Add a section first, then place almirahs here.', 'पहले अनुभाग जोड़ें, फिर अलमारियाँ रखें।')
                            : t('No almirahs in this section yet.', 'इस अनुभाग में अभी कोई अलमारी नहीं है।')}
                        </div>
                      ) : (
                        <>
                          <div className="rr-floor-grid">
                            {roomAlmirahs.map(({ sec, alm }) => {
                              const isSelected = activeAlmirahPair?.alm.place.id === alm.place.id;
                              const tier = occupancyTier(alm.pct, alm.capacity);
                              const gridStyle: React.CSSProperties = {};
                              if (alm.meta.x != null)
                                gridStyle.gridColumnStart = Math.max(1, Math.min(6, alm.meta.x + 1));
                              if (alm.meta.y != null)
                                gridStyle.gridRowStart = Math.max(1, Math.min(12, alm.meta.y + 1));
                              if (alm.meta.w && alm.meta.w > 1)
                                gridStyle.gridColumnEnd = `span ${Math.min(3, alm.meta.w)}`;
                              return (
                                <div
                                  key={alm.place.id}
                                  style={gridStyle}
                                  className={
                                    'rr-almirah-tile ' +
                                    tier +
                                    (isSelected ? ' selected' : '') +
                                    (alm.place.state !== 'Active' ? ' inactive' : '')
                                  }
                                >
                                  <button
                                    type="button"
                                    className="rr-almirah-hit"
                                    onClick={() => setSelectedAlmirahId(alm.place.id)}
                                  >
                                    <div className="spread">
                                      <code className="rr-code">
                                        {alm.meta.code || `#${alm.place.id}`}
                                      </code>
                                      {alm.capacity > 0 && (
                                        <span className={'occ-pct ' + tier}>{alm.pct}%</span>
                                      )}
                                    </div>
                                    <strong>{alm.place.name}</strong>
                                    <small>{sec.place.name}</small>
                                    <div className="rr-mini-shelves" aria-hidden="true">
                                      {(alm.children.length > 0
                                        ? alm.children.slice(0, 5)
                                        : [alm]
                                      ).map((sh) => {
                                        const shTier = occupancyTier(sh.pct, sh.capacity);
                                        const w =
                                          sh.capacity > 0
                                            ? Math.max(8, sh.pct)
                                            : sh.occupied > 0
                                              ? 25
                                              : 0;
                                        return (
                                          <div className="rr-mini-shelf-bar" key={sh.place.id}>
                                            <span
                                              className={shTier}
                                              style={{ width: `${w}%` }}
                                            />
                                          </div>
                                        );
                                      })}
                                    </div>
                                    <small>
                                      {number(alm.occupied)}
                                      {alm.capacity > 0 ? ` / ${number(alm.capacity)}` : ''}{' '}
                                      {t('files', 'फ़ाइलें')} · {alm.children.length}{' '}
                                      {t('shelves', 'शेल्फ')}
                                    </small>
                                  </button>
                                  {canManage && (
                                    <div className="rr-tile-tools">
                                      <Button
                                        variant="ghost"
                                        className="icon"
                                        aria-label={t('Edit almirah', 'अलमारी संपादित')}
                                        onClick={() => setItem(alm.place)}
                                      >
                                        <Pencil size={13} />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        className="icon"
                                        aria-label={t('Delete almirah', 'अलमारी हटाएँ')}
                                        onClick={() => startDelete(alm)}
                                      >
                                        <Trash2 size={13} />
                                      </Button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          <div className="row rr-legend">
                            <span>
                              <i className="good" /> &lt;70% {t('Available', 'उपलब्ध')}
                            </span>
                            <span>
                              <i className="warn" /> 70–89% {t('Filling', 'भर रहा')}
                            </span>
                            <span>
                              <i className="full" /> 90%+ {t('Near capacity', 'पूर्ण प्राय')}
                            </span>
                          </div>
                        </>
                      )}
                    </section>

                    <section className="card stack">
                      {activeAlmirahPair ? (
                        <>
                          <div className="spread">
                            <div>
                              <div className="row">
                                <h2>{activeAlmirahPair.alm.place.name}</h2>
                                {activeAlmirahPair.alm.meta.code && (
                                  <code className="rr-code">{activeAlmirahPair.alm.meta.code}</code>
                                )}
                                <Badge value={activeAlmirahPair.alm.place.state} />
                              </div>
                              <small>
                                {openRoom.place.name} / {activeAlmirahPair.sec.place.name}
                                {formatPlaceSummary(activeAlmirahPair.alm.place)
                                  ? ' · ' + formatPlaceSummary(activeAlmirahPair.alm.place)
                                  : ''}
                              </small>
                            </div>
                            {canManage && (
                              <div className="row">
                                {activeAlmirahPair.alm.place.state === 'Active' && (
                                  <Button onClick={() => openNewChild(activeAlmirahPair.alm.place)}>
                                    <Plus size={15} />
                                    {t('Add shelf', 'शेल्फ जोड़ें')}
                                  </Button>
                                )}
                                <Button
                                  variant="outline"
                                  onClick={() => setItem(activeAlmirahPair.alm.place)}
                                >
                                  <Pencil size={14} />
                                  {t('Edit', 'संपादित')}
                                </Button>
                                <Button
                                  variant="ghost"
                                  onClick={() => startDelete(activeAlmirahPair.alm)}
                                >
                                  <Trash2 size={14} />
                                </Button>
                              </div>
                            )}
                          </div>

                          <OccupancyBar
                            occupied={activeAlmirahPair.alm.occupied}
                            capacity={activeAlmirahPair.alm.capacity}
                            pct={activeAlmirahPair.alm.pct}
                          />

                          {activeAlmirahPair.alm.children.length === 0 ? (
                            <div className="empty">
                              <Layers />
                              {t(
                                'No shelves in this almirah yet. Add a shelf so records can be shelved here.',
                                'इस अलमारी में अभी कोई शेल्फ नहीं है। फ़ाइलें रखने के लिए शेल्फ जोड़ें।',
                              )}
                            </div>
                          ) : (
                            <div className="rr-rack-frame">
                              {activeAlmirahPair.alm.children.map((shelf) => {
                                const tier = occupancyTier(shelf.pct, shelf.capacity);
                                const tickCount = Math.min(
                                  18,
                                  Math.max(shelf.occupied > 0 ? 1 : 0, Math.round(shelf.pct / 5.5)),
                                );
                                return (
                                  <div className="rr-shelf-tray" key={shelf.place.id}>
                                    <div className="spread">
                                      <div className="row">
                                        {shelf.meta.code && (
                                          <code className="rr-code">{shelf.meta.code}</code>
                                        )}
                                        <strong>{shelf.place.name}</strong>
                                        <Badge value={shelf.place.state} />
                                      </div>
                                      <div className="row">
                                        <Link
                                          className="btn soft"
                                          to={'/search?shelf=' + shelf.place.id}
                                        >
                                          {number(shelf.occupied)} {t('files', 'फ़ाइलें')}
                                          <ExternalLink size={13} />
                                        </Link>
                                        {canManage && (
                                          <>
                                            <Button
                                              variant="outline"
                                              className="icon"
                                              aria-label={t('Edit shelf', 'शेल्फ संपादित')}
                                              onClick={() => setItem(shelf.place)}
                                            >
                                              <Pencil size={14} />
                                            </Button>
                                            <Button
                                              variant="ghost"
                                              className="icon"
                                              aria-label={t('Delete shelf', 'शेल्फ हटाएँ')}
                                              onClick={() => startDelete(shelf)}
                                            >
                                              <Trash2 size={14} />
                                            </Button>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                    <div className="rr-shelf-spines" aria-hidden="true">
                                      {Array.from({ length: tickCount }, (_, idx) => (
                                        <i key={idx} className={tier} />
                                      ))}
                                      {tickCount === 0 && (
                                        <small>{t('Empty rack', 'खाली शेल्फ')}</small>
                                      )}
                                    </div>
                                    <OccupancyBar
                                      compact
                                      occupied={shelf.occupied}
                                      capacity={shelf.capacity}
                                      pct={shelf.pct}
                                    />
                                    {shelf.meta.note && <small>{shelf.meta.note}</small>}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="empty">
                          <Warehouse />
                          {t(
                            'Select an almirah from the map to inspect its shelf rack.',
                            'शेल्फ रैक देखने के लिए मानचित्र से अलमारी चुनें।',
                          )}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              ) : visibleRooms.length === 0 ? (
                <div className="card empty">
                  <Warehouse />
                  {t(
                    'No record rooms found. Add a room to map out physical storage.',
                    'कोई अभिलेख कक्ष नहीं मिला। भौतिक भंडारण मैप करने के लिए कक्ष जोड़ें।',
                  )}
                </div>
              ) : (
                <div className="rr-rooms-grid">
                  {visibleRooms.map((room) => (
                    <article
                      key={room.place.id}
                      className={`card stack rr-room-card pastel pastel-${statusTone(room.place.state)}`}
                    >
                      <div className="spread">
                        <div className="row">
                          {room.meta.code && <code className="rr-code">{room.meta.code}</code>}
                          <Badge value={room.place.state} />
                        </div>
                        <small>{label(room.place.department)}</small>
                      </div>

                      <div>
                        <h3>
                          <Warehouse size={18} />
                          {room.place.name}
                        </h3>
                        <small>
                          {formatPlaceSummary(room.place) ||
                            t('No building or floor metadata', 'भवन या तल विवरण नहीं')}
                        </small>
                      </div>

                      <SpinePreview node={room} />

                      <OccupancyBar
                        occupied={room.occupied}
                        capacity={room.capacity}
                        pct={room.pct}
                      />

                      <div className="rr-room-counts">
                        <span>
                          <strong>{number(room.sectionsCount)}</strong> {t('Sections', 'अनुभाग')}
                        </span>
                        <span>
                          <strong>{number(room.almirahsCount)}</strong> {t('Almirahs', 'अलमारियाँ')}
                        </span>
                        <span>
                          <strong>{number(room.shelvesCount)}</strong> {t('Shelves', 'शेल्फ')}
                        </span>
                      </div>

                      <div className="spread rr-card-actions">
                        <Button
                          variant="soft"
                          onClick={() => {
                            setSelectedSectionId(null);
                            setSelectedAlmirahId(null);
                            change({ room: String(room.place.id) }, false);
                          }}
                        >
                          {t('Open room map', 'कक्ष मानचित्र खोलें')}
                          <ChevronRight size={15} />
                        </Button>
                        {canManage && (
                          <div className="row">
                            <Button
                              variant="outline"
                              aria-label={t('Edit room', 'कक्ष संपादित')}
                              onClick={() => setItem(room.place)}
                            >
                              <Pencil size={14} />
                              {t('Edit', 'संपादित')}
                            </Button>
                            <Button
                              variant="ghost"
                              aria-label={t('Delete room', 'कक्ष हटाएँ')}
                              onClick={() => startDelete(room)}
                            >
                              <Trash2 size={15} />
                            </Button>
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          );
        }}
      </Load>

      {item && (
        <Modal
          title={
            (item.id ? t('Edit ', 'संपादित करें · ') : t('Add ', 'जोड़ें · ')) +
            levelNames[item.level]
          }
          close={() => setItem(undefined)}
        >
          {(() => {
            const meta = parsePlaceMeta({
              layout: item.layout ?? '',
              code: item.code,
              capacity: item.capacity,
            });
            const parentRow =
              item.parent != null ? q.data?.find((x) => x.place.id === item.parent)?.place : null;
            return (
              <Form
                submit={async (d) => {
                  const capacity = Math.max(0, Number(d.get('capacity')) || 0);
                  const code = String(d.get('code') ?? '').trim();
                  const toNum = (k: string) => {
                    const raw = String(d.get(k) ?? '').trim();
                    return raw === '' ? null : Number(raw);
                  };
                  const packedLayout = packPlaceMeta({
                    code,
                    building: String(d.get('building') ?? ''),
                    floor: String(d.get('floor') ?? ''),
                    capacity,
                    x: toNum('x'),
                    y: toNum('y'),
                    w: toNum('w'),
                    note: String(d.get('note') ?? ''),
                  });
                  await save('/locations', {
                    ...item,
                    name: String(d.get('name') ?? '').trim(),
                    code,
                    capacity,
                    layout: packedLayout,
                    state: String(d.get('state') ?? 'Active'),
                    department: item.department ?? Number(d.get('department')),
                  });
                  toast.success(t('Location saved', 'स्थान सहेजा गया'));
                  setItem(undefined);
                }}
              >
                {parentRow && q.data && (
                  <small className="rr-modal-path">{path(q.data, parentRow)}</small>
                )}
                <div className="grid2">
                  <Field label={t('Name', 'नाम')}>
                    <input name="name" required defaultValue={item.name} />
                  </Field>
                  <Field label={t('Code', 'कोड')}>
                    <input
                      name="code"
                      maxLength={40}
                      placeholder={
                        item.level === 0
                          ? 'RM-01'
                          : item.level === 1
                            ? 'SEC-A'
                            : item.level === 2
                              ? 'AL-01'
                              : 'SH-01'
                      }
                      defaultValue={meta.code}
                    />
                  </Field>
                </div>
                {!item.department && (
                  <Field label={t('Department', 'विभाग')}>
                    <Select name="department" items={choices('Department')} />
                  </Field>
                )}
                {item.level === 0 && (
                  <div className="grid2">
                    <Field label={t('Building / wing', 'भवन / खंड')}>
                      <input name="building" defaultValue={meta.building} />
                    </Field>
                    <Field label={t('Floor', 'तल')}>
                      <input name="floor" defaultValue={meta.floor} />
                    </Field>
                  </div>
                )}
                {item.level === 2 && (
                  <div className="filters">
                    <Field label={t('Map column (0–5)', 'मैप कॉलम (0–5)')}>
                      <input
                        name="x"
                        type="number"
                        min={0}
                        max={5}
                        defaultValue={meta.x ?? ''}
                      />
                    </Field>
                    <Field label={t('Map row (0–11)', 'मैप पंक्ति (0–11)')}>
                      <input
                        name="y"
                        type="number"
                        min={0}
                        max={11}
                        defaultValue={meta.y ?? ''}
                      />
                    </Field>
                    <Field label={t('Column span (1–3)', 'चौड़ाई (1–3)')}>
                      <input
                        name="w"
                        type="number"
                        min={1}
                        max={3}
                        defaultValue={meta.w ?? ''}
                      />
                    </Field>
                  </div>
                )}
                <div className="grid2">
                  <Field label={t('Approx. capacity (files)', 'अनुमानित क्षमता (फ़ाइलें)')}>
                    <input
                      name="capacity"
                      type="number"
                      min={0}
                      defaultValue={meta.capacity || ''}
                      placeholder="0"
                    />
                  </Field>
                  <Field label={t('Status', 'स्थिति')}>
                    <Select
                      name="state"
                      items={['Active', 'Restricted', 'Maintenance', 'Inactive', 'Decommissioned'].map(
                        (x) => [x, x],
                      )}
                      defaultValue={item.state ?? 'Active'}
                    />
                  </Field>
                </div>
                <Field label={t('Layout / notes', 'विन्यास / टिप्पणी')}>
                  <input name="note" defaultValue={meta.note} />
                </Field>
                <small>
                  {t(
                    'Parent capacities roll up automatically from child shelves when shelf capacities are set.',
                    'शेल्फ क्षमता सेट होने पर अनुभाग, अलमारी व कक्ष की क्षमता स्वतः जुड़ जाती है।',
                  )}
                </small>
              </Form>
            );
          })()}
        </Modal>
      )}

      {removing && (
        <Modal
          title={t('Delete ', 'हटाएँ · ') + levelNames[removing.place.level]}
          close={() => setRemoving(undefined)}
        >
          <div className="stack">
            <p>
              <strong>{q.data ? path(q.data, removing.place) : removing.place.name}</strong>
            </p>
            {removing.children.length > 0 ? (
              <div className="error" role="alert">
                {t(
                  'This location still contains child locations. Delete its child sections, almirahs, or shelves first.',
                  'इस स्थान में अभी भी उप-स्थान हैं। पहले इसके अनुभाग, अलमारियाँ या शेल्फ हटाएँ।',
                )}
              </div>
            ) : removing.occupied > 0 ? (
              <div className="error" role="alert">
                {t(
                  'Files are still assigned here. Relocate those records before deleting this shelf.',
                  'यहाँ अभी फ़ाइलें रखी हैं। हटाने से पहले अभिलेखों को दूसरे शेल्फ पर ले जाएँ।',
                )}
              </div>
            ) : (
              <p>
                {t(
                  'Remove this empty location permanently? This action is recorded in operations history.',
                  'क्या इस खाली स्थान को स्थायी रूप से हटाएँ? यह कार्य संचालन इतिहास में दर्ज होगा।',
                )}
              </p>
            )}
            <div className="row end">
              <Button variant="outline" onClick={() => setRemoving(undefined)}>
                {t('Cancel', 'रद्द करें')}
              </Button>
              {removing.children.length === 0 && removing.occupied === 0 && (
                <Action
                  variant="danger"
                  run={async () => {
                    try {
                      await save('/locations/' + removing.place.id, undefined, 'DELETE');
                      toast.success(t('Location deleted', 'स्थान हटाया गया'));
                      if (removing.place.id === roomParam) change({ room: '' }, false);
                      setRemoving(undefined);
                    } catch (e) {
                      const msg = message(e);
                      if (/404|405|Not Found|Method Not Allowed/i.test(msg)) {
                        if (
                          confirm(
                            t(
                              'This server does not expose DELETE /locations/{id} yet. Mark this location as Decommissioned instead?',
                              'इस सर्वर पर DELETE /locations/{id} अभी उपलब्ध नहीं है। क्या इस स्थान को Decommissioned के रूप में बंद करें?',
                            ),
                          )
                        ) {
                          await save('/locations', {
                            ...removing.place,
                            state: 'Decommissioned',
                          });
                          toast.success(t('Location marked Decommissioned', 'स्थान निष्क्रिय किया गया'));
                          setRemoving(undefined);
                        }
                        return;
                      }
                      throw e;
                    }
                  }}
                >
                  <Trash2 size={15} />
                  {t('Delete', 'हटाएँ')}
                </Action>
              )}
            </div>
          </div>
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
  const [showFilters, setShowFilters] = useState(true);
  const close = () => {
    set(undefined);
    change({ issue: '' });
  };
  return (
    <div className="stack">
      <div className="spread">
        <div className="row">
          <Button
            variant={showFilters ? 'soft' : 'outline'}
            aria-expanded={showFilters}
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal size={15} />
            {showFilters ? t('Hide filters', 'फ़िल्टर छुपाएँ') : t('Show filters', 'फ़िल्टर दिखाएँ')}
          </Button>
          {showFilters && (
            <label className="row">
              <input
                type="checkbox"
                checked={params.has('open')}
                onChange={(e) => change({ open: e.target.checked ? 'true' : '' })}
              />
              {t('Outstanding only', 'केवल लंबित')}
            </label>
          )}
        </div>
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
                { sortValue: (x) => x.id },
              ],
              [
                t('Borrower', 'प्राप्तकर्ता'),
                (x) => employees.data?.find((e) => e.id === x.employeeId)?.name,
              ],
              [t('Purpose', 'उद्देश्य'), (x) => x.purpose],
              [t('Due', 'नियत तिथि'), (x) => x.due, { sortValue: (x) => Date.parse(x.due) || 0 }],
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
              [t('Expected', 'अपेक्षित'), (l) => l.expected, { sortValue: (l) => l.expected }],
              [t('Actual', 'वास्तविक'), (l) => l.actual ?? '—', { sortValue: (l) => l.actual ?? -1 }],
              [t('Returned', 'वापसी'), (l) => l.returned, { sortValue: (l) => l.returned }],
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
            [t('Date', 'तिथि'), (x) => fmt(x.at), { sortValue: (x) => Date.parse(x.at) || 0 }],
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
      <div className="tabs" role="tablist" aria-label={t('Record room sections', 'अभिलेख कक्ष खंड')}>
        {tabs.map(([k, name]) => (
          <button
            role="tab"
            aria-selected={tab?.[0] === k}
            className={tab?.[0] === k ? 'active' : ''}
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
