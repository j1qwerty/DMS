import type { FeatureKey, Features } from './features';
import type { Permission } from '../services/permissions';

export interface PaletteCommand {
  label: string;
  to: string;
  permission?: Permission;
  anyOf?: Permission[];
  features?: FeatureKey[];
}

/** Destinations and the same built-in client gates used by shell navigation. */
export const PALETTE_COMMANDS: PaletteCommand[] = [
  { label: 'Registry', to: '/files', permission: 'files.view' },
  { label: 'Search the registry', to: '/search', permission: 'files.view' },
  { label: 'Create a file', to: '/files/new', permission: 'files.create' },
  // { label: 'Overview dashboard', to: '/overview' }, — Overview hidden (round 6)
  { label: 'Issue desk', to: '/issue', permission: 'issue.issue' },
  { label: 'Return desk', to: '/return', permission: 'issue.return' },
  { label: 'Movement log', to: '/movement', anyOf: ['issue.issue', 'issue.return'] },
  { label: 'Digitization worklist', to: '/digitization', permission: 'digitization.view' },
  { label: 'Review queue', to: '/review', permission: 'digitization.view' },
  { label: 'Reports', to: '/reports', permission: 'reports.view' },
  { label: 'Locations', to: '/rooms', permission: 'locations.view', features: ['recordRoom'] },
  {
    label: 'Barcodes',
    to: '/barcodes',
    anyOf: ['barcodes.print', 'files.view'],
    features: ['barcode'],
  },
  { label: 'Scan desk', to: '/scan', permission: 'digitization.upload', features: ['barcode'] },
  { label: 'Maps', to: '/maps', permission: 'files.view', features: ['maps'] },
  { label: 'Employees', to: '/admin/employees', permission: 'employees.view' },
  {
    label: 'Locations designer',
    to: '/admin/locations',
    permission: 'locations.view',
    features: ['recordRoom'],
  },
  { label: 'Logins', to: '/admin/users', permission: 'users.view' },
  { label: 'Audit trail', to: '/admin/audit', permission: 'audit.view' },
  { label: 'Settings', to: '/settings' },
  { label: 'Support', to: '/support', features: ['support'] },
];

export function isPaletteCommandAllowed(
  command: PaletteCommand,
  features: Features,
  can: (permission: Permission) => boolean,
): boolean {
  return (
    (!command.permission || can(command.permission)) &&
    (!command.anyOf || command.anyOf.some(can)) &&
    (command.features ?? []).every((feature) => features[feature])
  );
}

export function visiblePaletteCommands(
  features: Features,
  can: (permission: Permission) => boolean,
  query = '',
): PaletteCommand[] {
  const needle = query.trim().toLowerCase();
  return PALETTE_COMMANDS.filter(
    (command) =>
      isPaletteCommandAllowed(command, features, can) &&
      (!needle || command.label.toLowerCase().includes(needle)),
  );
}
