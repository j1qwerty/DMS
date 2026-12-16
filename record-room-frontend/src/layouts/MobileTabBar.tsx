import { NavLink, useLocation } from 'react-router-dom';
import { Archive, ClipboardText, DotsThree, Files, ScanSmiley } from '@phosphor-icons/react';
import type { Icon } from '@phosphor-icons/react';
import { cn } from '../lib/utils';
import { useSession } from '../hooks/useService';
import { useFeatureLoadState, useFeatures, type FeatureKey } from '../lib/features';
import type { Permission } from '../services/permissions';

interface Tab {
  label: string;
  to: string;
  icon: Icon;
  permission?: Permission | Permission[];
  /** `on` shows it only with barcodes enabled, `off` only with barcodes disabled. */
  barcode?: 'on' | 'off';
  /** Feature group this tab belongs to; hidden while the group is off. */
  feature?: FeatureKey;
}

const tabs: Tab[] = [
  { label: 'Documents', to: '/files', icon: Files, permission: 'files.view' },
  { label: 'Scan', to: '/scan', icon: ScanSmiley, permission: 'digitization.upload', barcode: 'on' },
  { label: 'Digitization', to: '/digitization', icon: Archive, permission: 'digitization.view', barcode: 'off' },
  {
    label: 'Issue',
    to: '/issue',
    icon: ClipboardText,
    permission: ['issue.issue', 'issue.return'],
  },
];

/** Thumb-reach navigation for phones; the full menu stays one tap away under "More". */
export function MobileTabBar({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) {
  const location = useLocation();
  const { allowed } = useSession();
  const features = useFeatures();
  const featureState = useFeatureLoadState();
  const featuresReady = import.meta.env.VITE_API_MODE !== 'http' || featureState.status === 'ready';
  const visible = tabs.filter(
    (tab) =>
      (!tab.permission ||
        (Array.isArray(tab.permission)
          ? tab.permission.some((permission) => allowed(permission))
          : allowed(tab.permission))) &&
      (!tab.feature || (featuresReady && features[tab.feature])) &&
      (tab.barcode === undefined || (featuresReady && (tab.barcode === 'on') === features.barcode)),
  );

  return (
    <nav
      aria-label="Quick navigation"
      className="pb-safe fixed inset-x-0 bottom-0 z-30 flex border-t border-base bg-[var(--rr-surface)] pt-1 lg:hidden"
    >
      {visible.map((tab) => {
        const active = location.pathname.startsWith(tab.to);
        const Icon = tab.icon;
        return (
          <NavLink
            key={tab.to}
            to={tab.to}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'focus-ring flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold',
              active ? 'text-accent' : 'muted',
            )}
          >
            <Icon size={22} weight={active ? 'fill' : 'regular'} />
            {tab.label}
          </NavLink>
        );
      })}
      <button
        type="button"
        onClick={onMore}
        aria-expanded={moreOpen}
        aria-controls="primary-navigation"
        className="focus-ring muted flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold"
      >
        <DotsThree size={22} weight="bold" />
        More
      </button>
    </nav>
  );
}
