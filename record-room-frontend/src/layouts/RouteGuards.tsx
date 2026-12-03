import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { session } from '../services/impl/session';
import { useDb } from '../hooks/useService';
import { can, type Permission } from '../services/permissions';
import type { AppUser } from '../types';

/**
 * Re-renders when the session changes.
 *
 * Subscribing to the session rather than the store is what makes sign-out
 * redirect. Over HTTP a sign-out writes nothing to the store, so a guard that
 * only watched the store would keep rendering the app with a dead token.
 */
function useSessionUser(): AppUser | null {
  return useSyncExternalStore(session.subscribe, session.get, session.get);
}

/**
 * Client-side session gate.
 *
 * This is UX gating only — `docs/SECURITY.md` requires the .NET 10 API to
 * authorize every request independently.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  useDb();
  const location = useLocation();
  const user = useSessionUser();

  if (!user) {
    const from = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/login" replace state={{ from }} />;
  }
  return <>{children}</>;
}

export function RequirePermission({
  permission,
  children,
  fallback,
}: {
  permission: Permission;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  useDb();
  const location = useLocation();
  const user = useSessionUser();
  if (!user) {
    const from = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/login" replace state={{ from }} />;
  }
  if (can(user.role, permission)) return <>{children}</>;
  return (
    <>
      {fallback ?? (
        <div className="surface-flat rounded-2xl p-6 text-sm">
          <p className="font-semibold">Not available for your role</p>
          <p className="muted mt-2 leading-6">
            The <span className="font-mono text-xs">{permission}</span> capability is not granted to{' '}
            <span className="font-semibold">{user.role}</span>. Ask an administrator if you need it.
          </p>
        </div>
      )}
    </>
  );
}
