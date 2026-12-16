import { describe, expect, it } from 'vitest';
import type { Features } from '../src/lib/features';
import { visiblePaletteCommands } from '../src/lib/paletteCommands';
import type { Permission } from '../src/services/permissions';

const allFeatures: Features = { barcode: true, recordRoom: true, maps: true, support: true };

describe('palette destination gates', () => {
  it('applies built-in permissions to the same destinations gated in navigation', () => {
    const grants = new Set<Permission>(['files.view', 'reports.view', 'digitization.view']);
    const commands = visiblePaletteCommands(allFeatures, (permission) => grants.has(permission));
    const destinations = commands.map((command) => command.to);

    expect(destinations).toContain('/review');
    expect(destinations).toContain('/reports');
    expect(destinations).toContain('/barcodes');
    expect(destinations).toContain('/maps');
    expect(destinations).not.toContain('/admin/employees');
    expect(destinations).not.toContain('/admin/locations');
    expect(destinations).not.toContain('/admin/users');
    expect(destinations).not.toContain('/admin/audit');
  });

  it('requires every declared feature for a destination', () => {
    const features: Features = { barcode: true, recordRoom: false, maps: false, support: false };
    const commands = visiblePaletteCommands(features, () => true);
    const destinations = commands.map((command) => command.to);

    expect(destinations).not.toContain('/rooms');
    expect(destinations).toContain('/barcodes');
    expect(destinations).toContain('/scan');
    expect(destinations).not.toContain('/maps');
    expect(destinations).not.toContain('/support');
  });

  it('searches only the commands the current account may see', () => {
    const commands = visiblePaletteCommands(
      allFeatures,
      (permission) => permission === 'reports.view',
      'report',
    );

    expect(commands.map((command) => command.to)).toEqual(['/reports']);
  });
});
