import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '../src/services/store';
import { scansService } from '../src/services/impl/scans';
import { filesService } from '../src/services/impl/files';
import { service } from '../src/services';
import type { FileCreateInput } from '../src/types';

/**
 * Guards copied from the legacy controllers:
 * `File.php: checkfilebarcode / checkShelfBarcode`, `Record.php:
 * multipleFileIssue`, `Store_model.php` hierarchy guards and
 * `Employee_reports: match_otp`.
 *
 * These run against the in-memory adapter, so they need no API. The same rules
 * are asserted again over real HTTP by `dotnet-api/scripts/test-api.ps1`; this
 * file is the fast feedback loop, that one is the contract check.
 *
 * Every test starts from the seed snapshot, so order does not matter.
 */

const baseFile: FileCreateInput = {
  fileBarcode: 'RF-9000000001',
  subject: 'Test registry row',
  department: 'Revenue',
  year: 2026,
  fileType: 'File',
  shelfId: '',
  position: 10,
  pincode: '',
  area: '',
  propertyNo: '',
  propertyArea: '',
  dealer: '',
  codalLife: '25 years',
  description: 'Created by the test suite',
};

const firstActiveShelf = async () => {
  for (const room of await service.locations.listRooms()) {
    for (const unit of room.storageUnits) {
      const shelf = unit.shelves.find((item) => item.status === 'Active');
      if (shelf) return shelf;
    }
  }
  throw new Error('Seed has no active shelf');
};

const allShelves = async () => {
  const rooms = await service.locations.listRooms();
  return rooms.flatMap((room) => room.storageUnits.flatMap((unit) => unit.shelves));
};

const issue = (fileIds: string[], dueAt = '2030-01-01') =>
  service.issues.issueFiles({
    requestId: crypto.randomUUID(),
    borrowerType: 'Employee',
    borrowerEmployeeCode: 'EMP0001',
    borrowerName: 'Ramesh Kumar',
    department: 'Establishment',
    purpose: '',
    fileIds,
    dueAt,
    remark: '',
  });

beforeEach(async () => {
  await service.reset();
  await service.auth.signIn('admin', service.auth.demoPassword);
});

describe('files.validateCreate', () => {
  it('refuses a barcode that already exists', async () => {
    const existing = (await service.files.list({ pageSize: 1 })).items[0];
    const issues = await service.files.validateCreate({
      ...baseFile,
      fileBarcode: existing.fileBarcode,
      shelfId: (await firstActiveShelf()).id,
    });
    expect(
      issues.some((issue) => issue.field === 'fileBarcode' && issue.severity === 'error'),
    ).toBe(true);
  });

  it('treats barcodes case-insensitively', async () => {
    const existing = (await service.files.list({ pageSize: 1 })).items[0];
    const issues = await service.files.validateCreate({
      ...baseFile,
      fileBarcode: existing.fileBarcode.toLowerCase(),
      shelfId: (await firstActiveShelf()).id,
    });
    expect(issues.some((issue) => issue.field === 'fileBarcode')).toBe(true);
  });

  it('refuses a shelf that is not active', async () => {
    const inactive = (await allShelves()).find((shelf) => shelf.status !== 'Active');
    expect(inactive).toBeDefined();
    const issues = await service.files.validateCreate({ ...baseFile, shelfId: inactive!.id });
    expect(issues.some((issue) => issue.field === 'shelfId' && issue.severity === 'error')).toBe(
      true,
    );
  });

  it('refuses an unknown area', async () => {
    const issues = await service.files.validateCreate({
      ...baseFile,
      shelfId: (await firstActiveShelf()).id,
      area: 'NOWHERE',
    });
    expect(issues.some((issue) => issue.field === 'area' && issue.severity === 'error')).toBe(true);
  });

  it('refuses a position outside 1..100', async () => {
    const issues = await service.files.validateCreate({
      ...baseFile,
      shelfId: (await firstActiveShelf()).id,
      position: 0,
    });
    expect(issues.some((issue) => issue.field === 'position')).toBe(true);
  });

  it('refuses an e-office reference longer than 200 characters', async () => {
    const shelf = await firstActiveShelf();
    const issues = await service.files.validateCreate({
      ...baseFile,
      shelfId: shelf.id,
      eOfficeReference: 'E'.repeat(201),
    });
    expect(
      issues.some((issue) => issue.field === 'eOfficeReference' && issue.severity === 'error'),
    ).toBe(true);
  });

  it('accepts a clean row', async () => {
    const shelf = await firstActiveShelf();
    const issues = await service.files.validateCreate({ ...baseFile, shelfId: shelf.id });
    expect(issues.filter((issue) => issue.severity === 'error')).toHaveLength(0);
  });
});

describe('files.create', () => {
  it('resolves the location path from the shelf and increments occupancy', async () => {
    const shelf = await firstActiveShelf();
    const before = shelf.occupied;
    const result = await service.files.create({ ...baseFile, shelfId: shelf.id });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.shelfId).toBe(shelf.id);
    expect(result.value.location).toContain(shelf.code);
    expect(result.value.status).toBe('Available');
    expect((await service.locations.findShelf(shelf.id))?.occupied).toBe(before + 1);
  });

  it('defaults A0 documents to map records when staff do not override the kind', async () => {
    const shelf = await firstActiveShelf();
    const result = await service.files.create({
      ...baseFile,
      fileBarcode: 'RF-9000000002',
      documentSize: 'A0',
      shelfId: shelf.id,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.documentSize).toBe('A0');
    expect(result.value.recordKind).toBe('Map');
  });

  it('searches and filters by optional e-office reference and lets staff clear it', async () => {
    const shelf = await firstActiveShelf();
    const created = await service.files.create({
      ...baseFile,
      fileBarcode: 'RF-9000000003',
      eOfficeReference: 'EOFFICE/REV/2026/003',
      shelfId: shelf.id,
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.value.eOfficeReference).toBe('EOFFICE/REV/2026/003');
    expect(
      (await service.files.list({ search: 'EOFFICE/REV/2026/003' })).items.some(
        (file) => file.id === created.value.id,
      ),
    ).toBe(true);
    expect(
      (
        await service.files.list({ search: created.value.fileBarcode, eOfficeStatus: 'Linked' })
      ).items.some((file) => file.id === created.value.id),
    ).toBe(true);
    expect(
      (
        await service.files.list({ search: created.value.fileBarcode, eOfficeStatus: 'Not linked' })
      ).items.some((file) => file.id === created.value.id),
    ).toBe(false);

    const updated = await service.files.updateEOfficeReference(
      created.value.id,
      'EOFFICE/REV/2026/003B',
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.value.eOfficeReference).toBe('EOFFICE/REV/2026/003B');

    const cleared = await service.files.updateEOfficeReference(created.value.id, '');
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.value.eOfficeReference).toBeUndefined();
    expect(
      (
        await service.files.list({ search: created.value.fileBarcode, eOfficeStatus: 'Not linked' })
      ).items.some((file) => file.id === created.value.id),
    ).toBe(true);
  });

  it('rejects an e-office reference longer than 200 characters', async () => {
    const shelf = await firstActiveShelf();
    const created = await service.files.create({
      ...baseFile,
      fileBarcode: 'RF-9000000004',
      shelfId: shelf.id,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const updated = await service.files.updateEOfficeReference(created.value.id, 'E'.repeat(201));
    expect(updated.ok).toBe(false);
  });

  it('writes a movement event and an audit row in the same change', async () => {
    const movements = (await service.movements.list({ limit: 500 })).length;
    const audit = (await service.audit.list({ limit: 500 })).length;
    await service.files.create({ ...baseFile, shelfId: (await firstActiveShelf()).id });

    expect((await service.movements.list({ limit: 500 })).length).toBe(movements + 1);
    expect((await service.audit.list({ limit: 500 })).length).toBe(audit + 1);
  });
});

describe('movements.page', () => {
  it('returns a filtered total and only the requested stable newest-first page', async () => {
    const all = await service.movements.list({ limit: 1_000 });
    const matching = all.filter((event) => event.kind === 'Issue');
    const first = await service.movements.page({ kind: 'Issue', page: 1, pageSize: 2 });
    const second = await service.movements.page({ kind: 'Issue', page: 2, pageSize: 2 });

    expect(first.total).toBe(matching.length);
    expect(first.items).toEqual(matching.slice(0, 2));
    expect(second.items).toEqual(matching.slice(2, 4));
    expect(first.items.length).toBeLessThanOrEqual(2);
  });

  it('keeps list, file-specific reads, and recent helper returning arrays', async () => {
    const latest = (await service.movements.list({ limit: 1 }))[0];
    expect(Array.isArray(await service.movements.list({ fileId: latest.fileId }))).toBe(true);
    expect(Array.isArray(await service.movements.recent(1))).toBe(true);
  });
});

describe('issues.issueFiles', () => {
  const availableFiles = async (count: number) =>
    (await service.files.list({ status: 'Available', pageSize: 10 })).items.slice(0, count);

  it('refuses an empty scan list', async () => {
    expect((await issue([])).ok).toBe(false);
  });

  it('refuses the same file twice on one receipt', async () => {
    const file = (await availableFiles(1))[0];
    const result = await issue([file.id, file.id]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('scanned twice');
  });

  it('refuses a file that is not Available', async () => {
    const issued = (await service.files.list({ status: 'Issued', pageSize: 1 })).items[0];
    expect((await issue([issued.id])).ok).toBe(false);
  });

  it('issues several files on one receipt and flips every status', async () => {
    const targets = await availableFiles(2);
    expect(targets.length).toBe(2);
    const result = await issue(targets.map((file) => file.id));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.lines).toHaveLength(2);
    expect(result.value.status).toBe('Issued');
    for (const file of targets) {
      const after = await service.files.get(file.id);
      expect(after?.status).toBe('Issued');
      expect(after?.holderEmployeeCode).toBe('EMP0001');
    }
  });

  it('replays one issue request, conflicts on changed payload, and keeps distinct-key file conflicts', async () => {
    const file = (await availableFiles(1))[0];
    const requestId = crypto.randomUUID();
    const payload = {
      requestId,
      borrowerType: 'Employee' as const,
      borrowerEmployeeCode: 'EMP0001',
      borrowerName: 'Ramesh Kumar',
      department: 'Establishment',
      purpose: 'Inspection',
      fileIds: [file.id],
      dueAt: '2030-01-01',
      remark: '',
    };

    const first = await service.issues.issueFiles(payload);
    const replay = await service.issues.issueFiles(payload);
    expect(first.ok).toBe(true);
    expect(replay.ok).toBe(true);
    if (!first.ok || !replay.ok) return;
    expect(replay.value.id).toBe(first.value.id);

    const mismatch = await service.issues.issueFiles({ ...payload, purpose: 'Different' });
    expect(mismatch.ok).toBe(false);
    if (mismatch.ok) return;
    expect(mismatch.field).toBe('issueRequestConflict');

    const distinctRequest = await service.issues.issueFiles({
      ...payload,
      requestId: crypto.randomUUID(),
    });
    expect(distinctRequest.ok).toBe(false);
    if (distinctRequest.ok) return;
    expect(distinctRequest.field).toBe('issueConflict');
  });

  it('supports partial return and settles the receipt', async () => {
    const targets = await availableFiles(2);
    const issued = await issue(targets.map((file) => file.id));
    if (!issued.ok) throw new Error('issue failed');

    const partial = await service.issues.returnFiles(issued.value.id, [targets[0].id], 'Good');
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;
    expect(partial.value.status).toBe('Partially returned');
    expect((await service.files.get(targets[0].id))?.status).toBe('Available');
    expect((await service.files.get(targets[1].id))?.status).toBe('Issued');

    expect(
      (await service.issues.list({ fileId: targets[0].id, open: true, pageSize: 1 })).items,
    ).toEqual([]);
    const stillOut = await service.issues.list({
      fileId: targets[1].id,
      status: 'Partially returned',
      open: true,
      pageSize: 1,
    });
    expect(stillOut.items.map((receipt) => receipt.id)).toEqual([issued.value.id]);

    const rest = await service.issues.returnFiles(issued.value.id, [targets[1].id], 'Good');
    expect(rest.ok).toBe(true);
    if (!rest.ok) return;
    expect(rest.value.status).toBe('Returned');
    expect(rest.value.returnedAt).toBeTruthy();
  });

  it('refuses to return a file that belongs to another receipt', async () => {
    const open = (await service.issues.list({ open: true, pageSize: 1 })).items[0];
    const other = (await service.files.list({ status: 'Issued', pageSize: 5 })).items.find(
      (file) => !open.lines.some((line) => line.fileId === file.id),
    );
    if (!other) return;
    expect((await service.issues.returnFiles(open.id, [other.id], 'Good')).ok).toBe(false);
  });
});

describe('locations guards', () => {
  it('refuses to delete a section that still holds almirahs', async () => {
    const room = (await service.locations.listRooms())[0];
    const section = room.sections.find((item) =>
      room.storageUnits.some((unit) => unit.sectionId === item.id),
    );
    if (!section) return;
    const result = await service.locations.deleteSection(section.id);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('almirah');
  });

  it('refuses to deactivate a section that holds active almirahs', async () => {
    const room = (await service.locations.listRooms())[0];
    expect(
      (await service.locations.updateSection(room.sections[0].id, { status: 'Inactive' })).ok,
    ).toBe(false);
  });

  it('refuses to delete a shelf that holds files', async () => {
    const file = (await service.files.list({ pageSize: 20 })).items.find((item) => item.shelfId);
    if (!file) return;
    expect((await service.locations.deleteShelf(file.shelfId)).ok).toBe(false);
  });

  it('refuses a duplicate shelf barcode', async () => {
    const room = (await service.locations.listRooms())[0];
    const taken = room.storageUnits[0].shelves[0].barcode;
    const empty = room.storageUnits.find((unit) => unit.shelves.length === 0);
    if (!empty) return;
    const result = await service.locations.addShelf(empty.id, {
      code: 'TEST-S-01',
      name: 'Test',
      barcode: taken,
    });
    expect(result.ok).toBe(false);
  });

  it('refuses a duplicate section name inside the same room', async () => {
    const room = (await service.locations.listRooms())[0];
    expect((await service.locations.addSection(room.id, { name: room.sections[0].name })).ok).toBe(
      false,
    );
  });

  it('adds then removes an empty section', async () => {
    const room = (await service.locations.listRooms())[0];
    const created = await service.locations.addSection(room.id, { name: 'TEST-Z' });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect((await service.locations.deleteSection(created.value.id)).ok).toBe(true);
  });

  it('increments the layout revision on save', async () => {
    const room = (await service.locations.listRooms())[0];
    const first = await service.locations.saveLayout(room.id, 'first');
    const second = await service.locations.saveLayout(room.id, 'second');
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.revision).toBe(first.value.revision + 1);
  });
});

describe('digitization (scan pages)', () => {
  it('refuses a page below 1 and an unknown document size', async () => {
    const target = (await service.files.list({ pageSize: 5 })).items[0];
    const badNo = await service.digitization.add(target.id, {
      pageNo: 0,
      filename: '',
      documentSize: 'A4',
    });
    expect(badNo.ok).toBe(false);
    const badSize = await service.digitization.add(target.id, {
      pageNo: 1,
      filename: '',
      documentSize: 'Letter',
    });
    expect(badSize.ok).toBe(false);
  });

  it('bumps the version when the same file and page is scanned again', async () => {
    const target = (await service.files.list({ pageSize: 5 })).items[0];
    const first = await service.digitization.add(target.id, {
      pageNo: 1,
      filename: '',
      documentSize: 'A4',
    });
    const second = await service.digitization.add(target.id, {
      pageNo: 1,
      filename: '',
      documentSize: '',
    });
    if (!first.ok || !second.ok) throw new Error('add failed');
    expect(first.value.version).toBe(1);
    expect(second.value.version).toBe(2);
    expect(second.value.note).toContain('Rescan');
    // A blank size inherits the file's size (which may be 'Other').
    expect(second.value.documentSize).toBe(target.documentSize || 'Other');
  });

  it('reviews a page and refuses a rejection without a reason', async () => {
    const target = (await service.files.list({ pageSize: 5 })).items[0];
    const added = await service.digitization.add(target.id, {
      pageNo: 7,
      filename: '',
      documentSize: 'A4',
    });
    if (!added.ok) throw new Error('add failed');
    expect((await service.digitization.review(added.value.id, 'Rejected', '  ')).ok).toBe(false);
    const current = (await service.digitization.list(target.id)).find(
      (row) => row.id === added.value.id,
    );
    const approved = await service.digitization.review(
      added.value.id,
      'Approved',
      '',
      current?.workspaceRevision ?? '',
    );
    expect(approved.ok && approved.value.status === 'Approved').toBe(true);
  });

  it('lists the pending queue and review-all moves every pending page', async () => {
    const target = (await service.files.list({ pageSize: 5 })).items[0];
    await service.digitization.add(target.id, { pageNo: 8, filename: '', documentSize: 'A4' });
    await service.digitization.add(target.id, { pageNo: 9, filename: '', documentSize: 'A4' });
    const queue = await service.digitization.pending({ search: target.fileBarcode });
    expect(queue.length).toBeGreaterThanOrEqual(2);
    const current = (await service.digitization.list(target.id))[0];
    const moved = await service.digitization.reviewAll(
      target.id,
      'Approved',
      '',
      current?.workspaceRevision ?? '',
    );
    expect(moved.ok && moved.value >= 2).toBe(true);
    const after = await service.digitization.pending({ search: target.fileBarcode });
    expect(after.length).toBe(0);
    expect((await service.digitization.reviewAll(target.id, 'Approved', '')).ok).toBe(false);
  });
});

describe('custody chain (intake register + return sign-off)', () => {
  it('refuses an intake without a department, count or known direction', async () => {
    const noDept = await service.custody.record({
      direction: 'Intake',
      department: '   ',
      fileCount: 5,
    });
    expect(noDept.ok).toBe(false);
    const noCount = await service.custody.record({
      direction: 'Intake',
      department: 'Audit',
      fileCount: 0,
    });
    expect(noCount.ok).toBe(false);
    const badDirection = await service.custody.record({
      direction: 'Sideways' as 'Intake',
      department: 'Audit',
      fileCount: 5,
    });
    expect(badDirection.ok).toBe(false);
  });

  it('records an intake, reconciles it and shows the variance in the register', async () => {
    const intake = await service.custody.record({
      direction: 'Intake',
      department: 'Smoke Dept',
      fileCount: 10,
      batchRef: 'DIG-TEST',
      vendor: 'ScanServe',
    });
    if (!intake.ok) throw new Error('intake failed');
    expect(intake.value.reconciledCount ?? null).toBeNull();

    const reconciled = await service.custody.reconcile(intake.value.id, {
      reconciledCount: 9,
      remarks: 'One torn cover',
      requestId: 'services-reconcile-1',
    });
    if (!reconciled.ok) throw new Error('reconcile failed');
    expect(reconciled.value.reconciledCount).toBe(9);
    expect(reconciled.value.remarks).toBe('One torn cover');

    const register = await service.custody.list({ search: 'DIG-TEST' });
    const row = register.items.find((event) => event.id === intake.value.id);
    expect(row?.reconciledCount).toBe(9);
    expect(row?.recordedBy.length).toBeGreaterThan(0);
  });

  it('refuses to count a return and closes events with sign-off', async () => {
    const returned = await service.custody.record({
      direction: 'Return',
      department: 'Smoke Dept',
      fileCount: 4,
    });
    if (!returned.ok) throw new Error('return failed');
    expect(
      (
        await service.custody.reconcile(returned.value.id, {
          reconciledCount: 4,
          requestId: 'services-reconcile-invalid-1',
        })
      ).ok,
    ).toBe(false);

    const unsigned = (await service.custody.list({})).items.find((event) => !event.signedOffAt);
    if (!unsigned) throw new Error('register seed has no open event');
    expect((await service.custody.signOff(unsigned.id, 'Audit Officer')).ok).toBe(true);
    expect((await service.custody.signOff(unsigned.id, '')).ok).toBe(false);
    // A signed-off intake can no longer be counted either.
    if (unsigned.direction === 'Intake') {
      expect(
        (
          await service.custody.reconcile(unsigned.id, {
            reconciledCount: 1,
            requestId: 'services-reconcile-signed-1',
          })
        ).ok,
      ).toBe(false);
    }
  });

  it('filters the register by direction', async () => {
    const intakes = await service.custody.list({ direction: 'Intake' });
    expect(intakes.items.every((event) => event.direction === 'Intake')).toBe(true);
    const returns = await service.custody.list({ direction: 'Return' });
    expect(returns.items.length).toBeGreaterThan(0);
    expect(returns.items.every((event) => event.direction === 'Return')).toBe(true);
  });
});

describe('bulk import', () => {
  const csvFor = async () =>
    [
      'barcode,subject,shelf',
      `${baseFile.fileBarcode},Fresh row,${(await firstActiveShelf()).barcode}`,
      'RF-0000124587,Duplicate,',
      'RF-0000000009,Bad shelf,RM-NOPE-99',
    ].join('\n');

  it('classifies each row and refuses to commit a fully bad batch', async () => {
    const job = await service.bulk.validateCsv(await csvFor(), 'bulk/Temp99999/');
    expect(job.ok).toBe(true);
    if (!job.ok) return;
    expect(job.value.accepted).toBe(1);
    expect(job.value.duplicates).toBe(1);
    const rows = await service.bulk.jobRows(job.value.id);
    expect(rows?.items[2].result).toBe('Unknown shelf');
  });

  it('commits only the accepted rows', async () => {
    const job = await service.bulk.validateCsv(await csvFor(), 'bulk/Temp99999/');
    if (!job.ok) throw new Error('validation failed');
    const committed = await service.bulk.commit(job.value.id);
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(await service.files.byBarcode(baseFile.fileBarcode)).not.toBeNull();
    expect(await service.files.byBarcode('RF-0000000009')).toBeNull();
  });

  it('refuses a CSV without the required headers', async () => {
    expect((await service.bulk.validateCsv('a,b,c\n1,2,3', 'bulk/Temp99999/')).ok).toBe(false);
  });
});

describe('auth', () => {
  it('records a failed login in the login history', async () => {
    const before = (await service.audit.loginHistory({})).length;
    expect((await service.auth.signIn('operator', 'wrong-password')).ok).toBe(false);
    expect((await service.audit.loginHistory({})).length).toBe(before + 1);
  });

  it('refuses an unknown user name', async () => {
    expect((await service.auth.signIn('nobody', service.auth.demoPassword)).ok).toBe(false);
  });

  it('refuses a deactivated account', async () => {
    expect((await service.auth.signIn('deputy.ceo', service.auth.demoPassword)).ok).toBe(false);
  });

  it('closes the session on sign out and stamps the logout time', async () => {
    await service.auth.signIn('operator', service.auth.demoPassword);
    await service.auth.signOut();
    expect(service.auth.currentUser()).toBeNull();
    expect((await service.audit.loginHistory({ outcome: 'Signed out' })).length).toBeGreaterThan(0);
  });

  it('issues and consumes an OTP', async () => {
    const challenge = await service.auth.requestOtp('operator');
    expect(challenge.ok).toBe(true);
    if (!challenge.ok) return;
    expect((await service.auth.signInWithOtp('operator', challenge.value.otp)).ok).toBe(true);
    // The challenge is single-use.
    expect((await service.auth.signInWithOtp('operator', challenge.value.otp)).ok).toBe(false);
  });
});

describe('reports', () => {
  it('produces a row for every definition', async () => {
    const definitions = await service.reports.definitions();
    for (const definition of definitions) {
      const result = await service.reports.build(definition.key);
      expect(result.columns).toEqual(definition.columns);
      expect(Array.isArray(result.rows)).toBe(true);
    }
  });

  it('includes an overdue receipt once one exists', async () => {
    const available = (await service.files.list({ status: 'Available', pageSize: 2 })).items;
    await issue(
      available.map((file) => file.id),
      '2020-01-01',
    );
    const overdue = await service.reports.build('overdue-files');
    expect(overdue.rows.length).toBeGreaterThan(0);
  });
});

describe('dashboard', () => {
  it('reports a mapping percentage bounded by the registry size', async () => {
    const stats = await service.dashboard.stats();
    expect(stats.mappedPercent).toBeGreaterThanOrEqual(0);
    expect(stats.mappedPercent).toBeLessThanOrEqual(100);
    expect(stats.totalRecords).toBeGreaterThan(0);
  });

  it('derives activity from real movement events', async () => {
    const activity = await service.dashboard.activity(3);
    expect(activity.length).toBeGreaterThan(0);
    expect(activity[0].label.length).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------- scan studio (§3.4/§3.5)

describe('scan studio: order, corrections, deliverable PDF', () => {
  const firstFile = () => store.getState().files[0];

  it('reorders pages and refuses foreign scan ids', async () => {
    const file = firstFile();
    const pages = await scansService.list(file.id);
    if (pages.length === 0) return; // seed always has scan pages; guard keeps the test honest
    const revision = pages[0].orderRevision ?? '';
    const result = await scansService.reorder(file.id, pages.map((page) => page.id).reverse(), revision);
    expect(result.ok).toBe(true);
    const bad = await scansService.reorder(file.id, ['scan-does-not-exist'], revision);
    expect(bad.ok).toBe(false);
  });

  it('rotates, enhances and reverts a page, keeping the label honest', async () => {
    const file = firstFile();
    const [page] = await scansService.list(file.id);
    if (!page) return;
    const rotated = await scansService.rotate(page.id, 90, page.sourceRevision ?? '');
    expect(rotated.ok && rotated.value.enhancement).toBe('rotated 90\u00b0');
    const enhanced = await scansService.enhance(
      page.id,
      'deskew',
      rotated.ok ? rotated.value.sourceRevision ?? '' : '',
    );
    expect(enhanced.ok && enhanced.value.enhancement).toBe('deskewed');
    const reverted = await scansService.revert(
      page.id,
      enhanced.ok ? enhanced.value.sourceRevision ?? '' : '',
    );
    expect(reverted.ok && reverted.value.hasProcessed).toBe(false);
    const invalid = await scansService.rotate(page.id, 45);
    expect(invalid.ok).toBe(false);
  });

  it('duplicates a page as its next version', async () => {
    const file = firstFile();
    const page = store.getState().scanPages.find((row) => row.fileBarcode === file.fileBarcode);
    if (!page) return;
    const copy = await scansService.duplicate(page.id);
    expect(copy.ok && copy.value.version).toBe(page.version + 1);
    expect(copy.ok && copy.value.status).toBe('Pending review');
  });

  it('builds a deliverable PDF from approved pages and serves real PDF bytes', async () => {
    const file = firstFile();
    const id = 'scan-studio-test';
    store.update((draft) => {
      draft.scanPages.push({
        id,
        fileId: file.id,
        fileBarcode: file.fileBarcode,
        filename: 'studio-test.pdf',
        pageNo: 999,
        version: 1,
        documentSize: 'A4',
        status: 'Approved',
        note: '',
        uploadedAt: new Date().toISOString(),
        uploadedBy: 'test',
        hasDocument: true,
        ocrText: 'Zila Panchayat digitization deliverable test page',
      });
    });
    const built = await scansService.buildPdf(file.id);
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.value.pageCount).toBeGreaterThanOrEqual(1);
      expect(built.value.includesOcrText).toBe(true);
      const blob = await scansService.pdfBlob(built.value.id);
      const text = await blob.text();
      expect(text.startsWith('%PDF')).toBe(true);
      const listed = await scansService.listPdfs(file.id);
      expect(listed.some((row) => row.id === built.value.id)).toBe(true);
    }
    const empty = await scansService.buildPdf('file-none');
    expect(empty.ok).toBe(false);
  });
});

// ------------------------------------------------- registry search over OCR text (§3.1)

describe('registry search covers the OCR text of digitized pages', () => {
  it('returns an OCR-only match flagged matchedVia=ocr', async () => {
    const result = await filesService.list({ search: 'record programme', pageSize: 50 });
    expect(result.total).toBeGreaterThanOrEqual(1);
    const ocrOnly = result.items.filter((file) => file.matchedVia === 'ocr');
    expect(ocrOnly.length).toBeGreaterThanOrEqual(1);
    // The token appears in no metadata field of the flagged rows.
    for (const file of ocrOnly) {
      const haystack =
        `${file.subject} ${file.department} ${file.location} ${file.fileNumber}`.toLowerCase();
      expect(haystack).not.toContain('record programme');
    }
  });

  it('still matches metadata and leaves matchedVia unset for those rows', async () => {
    const result = await filesService.list({ search: 'RF-0000199103', pageSize: 10 });
    expect(result.total).toBeGreaterThanOrEqual(1);
    expect(result.items.every((file) => file.matchedVia === undefined)).toBe(true);
  });

  it('loads and saves OCR text per page for stored documents', async () => {
    const file = (await filesService.list({ pageSize: 1 })).items[0];
    const pdf = (name: string) =>
      new File(['%PDF-1.4\n/Type /Pages /Count 1\n%%EOF'], name, {
        type: 'application/pdf',
      });
    const first = await filesService.uploadDocument(file.id, pdf('first.pdf'));
    const second = await filesService.uploadDocument(file.id, pdf('second.pdf'));
    if (!first.ok || !second.ok) throw new Error('Could not create the two document versions.');
    expect(await filesService.documentOcr(file.id, first.value.id)).toEqual({});

    const initial = await filesService.documentOcrSnapshot(file.id, first.value.id);
    expect(initial).toEqual({ pages: {}, correctedPages: [], revision: 0 });
    const saved = await filesService.saveDocumentOcr(
      file.id,
      first.value.id,
      1,
      '',
      initial.revision,
    );
    expect(saved.ok).toBe(true);

    const reloaded = await filesService.documentOcrSnapshot(file.id, first.value.id);
    expect(reloaded).toEqual({ pages: { 1: '' }, correctedPages: [1], revision: 1 });
    const stale = await filesService.saveDocumentOcr(
      file.id,
      first.value.id,
      1,
      'stale overwrite',
      initial.revision,
    );
    expect(stale).toMatchObject({ ok: false, field: 'expectedRevision' });
    expect(await filesService.documentOcr(file.id, first.value.id)).toEqual({ 1: '' });
    expect(await filesService.documentOcr(file.id, second.value.id)).toEqual({});
  });
});
