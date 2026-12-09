import { lazy, Suspense, useEffect, type ComponentType } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { AppShell } from './layouts/AppShell';
import { ToastHost } from './components/ui/Toasts';
import { AdminLayout } from './admin/AdminLayout';
import { RequireAuth, RequirePermission } from './layouts/RouteGuards';
// Overview is hidden for this deployment (round 6); the dashboard code stays for when it returns.
// import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { RequireFeature } from './components/RequireFeature';
import { loadRuntimeFeatures } from './lib/features';
import { apiBase } from './services/http/client';
import { service } from './services';
import { session } from './services/impl/session';
import { realtime } from './services/realtime';

/**
 * Routes are code-split so an operator opening the issue desk does not
 * download the location designer, the audit log or the barcode centre. The
 * Login stays eager as the signed-out entry point. The overview/dashboard route
 * is intentionally hidden in this deployment; `/` redirects to the registry.
 */

const SearchPage = lazy(() =>
  import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })),
);
const RoomsPage = lazy(() => import('./pages/RoomsPage').then((m) => ({ default: m.RoomsPage })));
const RoomDetailPage = lazy(() =>
  import('./pages/RoomDetailPage').then((m) => ({ default: m.RoomDetailPage })),
);
const FilesPage = lazy(() => import('./pages/FilesPage').then((m) => ({ default: m.FilesPage })));
const FileDetailPage = lazy(() =>
  import('./pages/FileDetailPage').then((m) => ({ default: m.FileDetailPage })),
);
const NewFilePage = lazy(() =>
  import('./pages/NewFilePage').then((m) => ({ default: m.NewFilePage })),
);
const IssueReturnDeskPage = lazy(() =>
  import('./pages/IssueReturnDeskPage').then((m) => ({ default: m.IssueReturnDeskPage })),
);
const MovementPage = lazy(() =>
  import('./pages/MovementPage').then((m) => ({ default: m.MovementPage })),
);
const BarcodesPage = lazy(() =>
  import('./pages/BarcodesPage').then((m) => ({ default: m.BarcodesPage })),
);
const ScanPage = lazy(() => import('./pages/ScanPage').then((m) => ({ default: m.ScanPage })));
const DigitizationPage = lazy(() =>
  import('./pages/DigitizationPage').then((m) => ({ default: m.DigitizationPage })),
);
const ReviewPage = lazy(() =>
  import('./pages/ReviewPage').then((m) => ({ default: m.ReviewPage })),
);
const ReviewFilePage = lazy(() =>
  import('./pages/ReviewFilePage').then((m) => ({ default: m.ReviewFilePage })),
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const SupportPage = lazy(() =>
  import('./pages/SupportPage').then((m) => ({ default: m.SupportPage })),
);

const UsersPage = lazy(() => import('./admin/UsersPage').then((m) => ({ default: m.UsersPage })));
const EmployeesPage = lazy(() =>
  import('./admin/EmployeesPage').then((m) => ({ default: m.EmployeesPage })),
);
const DepartmentsPage = lazy(() =>
  import('./admin/DepartmentsPage').then((m) => ({ default: m.DepartmentsPage })),
);
const LocationsPage = lazy(() =>
  import('./admin/LocationsPage').then((m) => ({ default: m.LocationsPage })),
);
const BulkImportPage = lazy(() =>
  import('./admin/BulkImportPage').then((m) => ({ default: m.BulkImportPage })),
);
const MapsPage = lazy(() => import('./admin/MapsPage').then((m) => ({ default: m.MapsPage })));
const AuditPage = lazy(() => import('./admin/AuditPage').then((m) => ({ default: m.AuditPage })));

/** Re-mounts the search page when the top-bar query changes so its input follows the URL. */
function KeyedSearchPage() {
  const [params] = useSearchParams();
  return <SearchPage key={params.get('q') ?? ''} />;
}

/** Keeps the layout mounted while a route chunk loads, so the shell does not flash. */
function RouteFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-live="polite">
      <div className="flex items-center gap-3 text-sm muted">
        <span className="size-2 animate-pulse rounded-full bg-[var(--rr-accent)]" />
        Loading…
      </div>
    </div>
  );
}

const guarded = (
  Page: ComponentType,
  permission: Parameters<typeof RequirePermission>[0]['permission'],
) => (
  <RequirePermission permission={permission}>
    <Page />
  </RequirePermission>
);

const guardedFeature = (
  Page: ComponentType,
  permission: Parameters<typeof RequirePermission>[0]['permission'],
  feature: Parameters<typeof RequireFeature>[0]['feature'],
) => (
  <RequirePermission permission={permission}>
    <RequireFeature feature={feature}>
      <Page />
    </RequireFeature>
  </RequirePermission>
);

export function App() {
  // In http mode the API says which features are on; the build-time flag is the fallback.
  useEffect(() => {
    if (import.meta.env.VITE_API_MODE !== 'http') return;
    const refresh = () => {
      void loadRuntimeFeatures(apiBase());
      if (session.get()) void service.auth.refreshCapabilities();
    };
    refresh();
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const refreshForTokenChange = () => {
      if (session.get()) void service.auth.refreshCapabilities();
    };
    const unsubscribePermissionsChanged = realtime.onPermissionsChanged(() => {
      if (session.get()) void service.auth.refreshCapabilities();
    });
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('rr-auth-token-change', refreshForTokenChange);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      unsubscribePermissionsChanged();
      window.removeEventListener('focus', refresh);
      window.removeEventListener('rr-auth-token-change', refreshForTokenChange);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, []);

  return (
    <BrowserRouter>
      <Suspense fallback={<RouteFallback />}>
        <ToastHost />
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            element={
              <RequireAuth>
                <AppShell />
              </RequireAuth>
            }
          >
            <Route path="/" element={<Navigate to="/files" replace />} />
            {/* <Route path="/overview" element={<DashboardPage />} /> — Overview hidden (round 6). */}
            <Route path="/search" element={guarded(KeyedSearchPage, 'files.view')} />
            <Route
              path="/rooms"
              element={guardedFeature(RoomsPage, 'locations.view', 'recordRoom')}
            />
            <Route
              path="/rooms/:roomId"
              element={guardedFeature(RoomDetailPage, 'locations.view', 'recordRoom')}
            />
            <Route path="/files" element={guarded(FilesPage, 'files.view')} />
            <Route path="/files/new" element={guarded(NewFilePage, 'files.create')} />
            <Route path="/files/:fileId" element={guarded(FileDetailPage, 'files.view')} />
            <Route path="/files/:fileId/details" element={guarded(FileDetailPage, 'files.view')} />
            <Route path="/files/:fileId/scan" element={guarded(FileDetailPage, 'files.view')} />
            <Route path="/files/:fileId/preview" element={guarded(FileDetailPage, 'files.view')} />
            <Route path="/files/:fileId/ocr" element={guarded(FileDetailPage, 'files.view')} />
            <Route
              path="/files/:fileId/studio"
              element={
                <RequirePermission permission="files.view">
                  <RequirePermission permission="studio.use">
                    <FileDetailPage />
                  </RequirePermission>
                </RequirePermission>
              }
            />
            <Route
              path="/files/:fileId/map"
              element={
                <RequirePermission permission="files.view">
                  <RequireFeature feature="maps" disabledContent={<FileDetailPage />}>
                    <FileDetailPage />
                  </RequireFeature>
                </RequirePermission>
              }
            />
            <Route
              path="/maps"
              element={guardedFeature(MapsPage, 'files.view', 'maps')}
            />
            {/* Round 6: one desk — the receipt log on the page, issue/return sections expand on demand. */}
            <Route
              path="/issue"
              element={
                <RequirePermission anyOf={['issue.issue', 'issue.return']}>
                  <IssueReturnDeskPage />
                </RequirePermission>
              }
            />
            <Route
              path="/return"
              element={
                <RequirePermission permission="issue.return">
                  <IssueReturnDeskPage initialSection="return" />
                </RequirePermission>
              }
            />
            <Route
              path="/movement"
              element={
                <RequirePermission anyOf={['issue.issue', 'issue.return']}>
                  <MovementPage />
                </RequirePermission>
              }
            />
            <Route
              path="/barcodes"
              element={
                <RequirePermission anyOf={['barcodes.print', 'files.view']}>
                  <RequireFeature feature="barcode">
                    <BarcodesPage />
                  </RequireFeature>
                </RequirePermission>
              }
            />
            <Route
              path="/scan"
              element={guardedFeature(ScanPage, 'digitization.upload', 'barcode')}
            />
            <Route path="/digitization" element={guarded(DigitizationPage, 'digitization.view')} />
            {/* The register moved under Digitization as a tab; old links follow. */}
            <Route path="/custody" element={<Navigate to="/digitization?tab=custody" replace />} />
            {/* Round 5: the scan review queue is its own Review section; one
                file's decisions get their own page (not a modal). */}
            <Route path="/review" element={guarded(ReviewPage, 'digitization.view')} />
            <Route path="/review/:fileId" element={guarded(ReviewFilePage, 'digitization.view')} />
            <Route path="/reports" element={guarded(ReportsPage, 'reports.view')} />
            <Route
              path="/support"
              element={
                <RequireFeature feature="support">
                  <SupportPage />
                </RequireFeature>
              }
            />
            <Route path="/settings" element={<SettingsPage />} />

            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={guarded(UsersPage, 'users.view')} />
              <Route path="users" element={guarded(UsersPage, 'users.view')} />
              <Route path="employees" element={guarded(EmployeesPage, 'employees.view')} />
              <Route path="departments" element={guarded(DepartmentsPage, 'employees.view')} />
              <Route
                path="locations"
                element={guardedFeature(LocationsPage, 'locations.view', 'recordRoom')}
              />
              <Route path="bulk-import" element={guarded(BulkImportPage, 'files.bulkImport')} />
              <Route
                path="maps"
                element={guardedFeature(MapsPage, 'files.view', 'maps')}
              />
              <Route path="audit" element={guarded(AuditPage, 'audit.view')} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
