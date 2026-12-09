import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  FEATURE_GROUPS,
  useFeatureLoadState,
  useFeatures,
  loadRuntimeFeatures,
  type Features,
} from '../lib/features';
import { apiBase } from '../services/http/client';

/** Explains when a page belongs to a feature that is switched off. */
export function RequireFeature({
  feature,
  children,
  disabledContent,
}: {
  feature: keyof Features;
  children: ReactNode;
  disabledContent?: ReactNode;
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
  if (features[feature]) return <>{children}</>;
  if (disabledContent !== undefined) return <>{disabledContent}</>;

  const featureLabel = FEATURE_GROUPS.find((group) => group.key === feature)?.label ?? feature;
  return (
    <section
      className="surface-flat rounded-2xl p-6"
      role="region"
      aria-labelledby="feature-unavailable-title"
    >
      <h1 id="feature-unavailable-title" className="text-lg font-semibold">
        {featureLabel} is unavailable
      </h1>
      <p className="muted mt-2 leading-6">
        This feature is turned off for this deployment.
      </p>
      <Link
        to="/files"
        className="focus-ring mt-4 inline-flex rounded-lg border border-base px-3 py-2 font-semibold"
      >
        Go to the file registry
      </Link>
    </section>
  );
}
