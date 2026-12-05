import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useFeatureLoadState, useFeatures, loadRuntimeFeatures, type Features } from '../lib/features';
import { apiBase } from '../services/http/client';

/** Sends people home when a page belongs to a feature that is switched off. */
export function RequireFeature({
  feature,
  children,
}: {
  feature: keyof Features;
  children: ReactNode;
}) {
  const features = useFeatures();
  const loadState = useFeatureLoadState();
  if (import.meta.env.VITE_API_MODE === 'http' && loadState.status === 'loading') {
    return <div className="surface-flat rounded-2xl p-6 text-sm" role="status">Checking deployment features…</div>;
  }
  if (import.meta.env.VITE_API_MODE === 'http' && loadState.status === 'error') {
    return (
      <div className="surface-flat rounded-2xl p-6 text-sm" role="alert">
        <p className="font-semibold">Feature availability could not be verified.</p>
        <p className="muted mt-2 leading-6">{loadState.error}</p>
        <button
          type="button"
          className="focus-ring mt-3 rounded-lg border border-base px-3 py-2 font-semibold"
          onClick={() => void loadRuntimeFeatures(apiBase())}
        >
          Retry feature check
        </button>
      </div>
    );
  }
  return features[feature] ? <>{children}</> : <Navigate to="/files" replace />;
}
