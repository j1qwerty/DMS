import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { session } from '../services/impl/session';
import { useDb } from '../hooks/useService';
import { useSession } from '../hooks/useService';
import { can, type Permission } from '../services/permissions';
import type { AppUser } from '../types';
import { returnPathFromLocation } from './returnPath';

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
    const from = returnPathFromLocation(location);
    return <Navigate to="/login" replace state={{ from }} />;
  }
  return <>{children}</>;
}

export function RequirePermission({
  permission,
  anyOf,
  children,
  fallback,
}: {
  permission?: Permission;
  anyOf?: Permission[];
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { user, capabilities, refreshCapabilities } = useSession();
  const location = useLocation();
  if (!user) {
    const from = returnPathFromLocation(location);
    return <Navigate to="/login" replace state={{ from }} />;
  }

  if (import.meta.env.VITE_API_MODE === 'http') {
    if (capabilities.userId !== user.id || capabilities.status === 'loading') {
      return <div className="surface-flat rounded-2xl p-6 text-sm" role="status">Checking your permissions…</div>;
    }
    if (capabilities.status === 'error') {
      return (
        <div className="surface-flat rounded-2xl p-6 text-sm" role="alert">
          <p className="font-semibold">Access could not be verified.</p>
          <p className="muted mt-2 leading-6">{capabilities.error ?? 'Reconnect to the API and try again.'}</p>
          <button
            type="button"
            className="focus-ring mt-3 rounded-lg border border-base px-3 py-2 font-semibold"
            onClick={() => void refreshCapabilities()}
          >
            Retry access check
          </button>
        </div>
      );
    }
  }
  const granted = anyOf
    ? anyOf.some((candidate) => can(user.role, candidate))
    : permission !== undefined && can(user.role, permission);
  if (granted) return <>{children}</>;
  const required = permission ?? anyOf?.join(' or ') ?? 'an applicable capability';
  return (
    <>
      {fallback ?? (
        <div className="surface-flat rounded-2xl p-6 text-sm">
          <p className="font-semibold">Not available for your role</p>
          <p className="muted mt-2 leading-6">
            The <span className="font-mono text-xs">{required}</span> capability is not granted to{' '}
            <span className="font-semibold">{user.role}</span>. Ask an administrator if you need it.
          </p>
        </div>
      )}
    </>
  );
}
