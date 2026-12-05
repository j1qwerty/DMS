import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { MobileTabBar } from './MobileTabBar';
import { SubNav } from './SubNav';
import { ScrollTop } from '../components/ScrollTop';
import { PageTransition } from '../components/PageTransition';

export function AppShell() {
  const [dark, setDark] = useState(() => localStorage.getItem('rr-dark') === '1');
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigationType = useNavigationType();
  const fileListScroll = useRef(new Map<string, number>());

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('rr-dark', dark ? '1' : '0');
  }, [dark]);

  // Keep the list's position with its exact history entry and query. This lets
  // Back from a record return to the same filtered place without changing the
  // normal top-of-page behavior for other routes.
  useEffect(() => {
    const rememberFileListPosition = () => {
      if (location.pathname !== '/files') return;
      const positions = fileListScroll.current;
      const key = `${location.key}:${location.search}`;
      positions.set(key, window.scrollY);
      if (positions.size > 50) {
        const oldestKey = positions.keys().next().value;
        if (oldestKey) positions.delete(oldestKey);
      }
    };
    window.addEventListener('scroll', rememberFileListPosition, { passive: true });
    return () => window.removeEventListener('scroll', rememberFileListPosition);
  }, [location.key, location.pathname, location.search]);

  useEffect(() => {
    if (location.pathname === '/files') {
      // Filter, sort and page changes already preserve their own scroll position.
      if (navigationType !== 'POP') return;

      const saved = fileListScroll.current.get(`${location.key}:${location.search}`);
      if (saved !== undefined) {
        let frame = 0;
        const startedAt = performance.now();
        const restoreWhenContentIsReady = (now: number) => {
          const canRestore = document.documentElement.scrollHeight - window.innerHeight >= saved;
          if (canRestore || now - startedAt >= 2_000) {
            window.scrollTo({ top: saved });
            return;
          }
          frame = window.requestAnimationFrame(restoreWhenContentIsReady);
        };
        frame = window.requestAnimationFrame(restoreWhenContentIsReady);
        return () => window.cancelAnimationFrame(frame);
      }
    }
    window.scrollTo({ top: 0 });
  }, [location.key, location.pathname, location.search, navigationType]);

  return (
    <div className="min-h-dvh bg-[var(--rr-bg)] text-[var(--rr-text)]">
      <div className="flex min-h-dvh">
        <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
        <div className="min-w-0 flex-1">
          <Topbar
            dark={dark}
            setDark={setDark}
            onMenu={() => setMobileOpen(true)}
            mobileMenuOpen={mobileOpen}
          />
          <main className="mx-auto max-w-[1400px] px-3 pb-28 pt-5 sm:px-5 md:px-6 lg:px-8 lg:pb-10 lg:pt-7">
            <PageTransition>
              <SubNav />
              <Outlet />
            </PageTransition>
          </main>
        </div>
      </div>
      <MobileTabBar onMore={() => setMobileOpen(true)} moreOpen={mobileOpen} />
      <ScrollTop />
    </div>
  );
}
