import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium, request } from 'playwright';

const frontendUrl = requiredUrl('RR_SMOKE_FRONTEND_URL');
const apiUrl = requiredUrl('RR_SMOKE_API_URL');
const username = required('RR_SMOKE_USER');
const password = required('RR_SMOKE_PASSWORD');
const browserChannel = process.env.RR_SMOKE_BROWSER_CHANNEL?.trim();
assert.ok(
  !browserChannel || browserChannel === 'chrome',
  'RR_SMOKE_BROWSER_CHANNEL may be omitted or set to chrome.',
);
assert.notEqual(
  frontendUrl.origin,
  apiUrl.origin,
  'Frontend and API must use separate local URLs.',
);

const browser = await chromium.launch({
  headless: true,
  ...(browserChannel ? { channel: browserChannel } : {}),
});
const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await context.newPage();
const pageErrors = [];
const consoleDiagnostics = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') consoleDiagnostics.push(message.text());
});

let api;
let recordId;
let documentIds = [];
let failure;
const ocrMarker = `OCRPERSIST${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;

try {
  await page.goto(new URL('/login', frontendUrl).href, { waitUntil: 'domcontentloaded' });
  await page.locator('#login-user').fill(username);
  await page.locator('#login-password').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL('**/files', { timeout: 30_000 });

  const token = await page.evaluate(() => globalThis.localStorage.getItem('rr-token'));
  assert.ok(token, 'Login did not store an API token.');
  api = await request.newContext({
    baseURL: apiUrl.origin,
    extraHTTPHeaders: { Authorization: `Bearer ${token}` },
  });

  const health = await api.get('/api/health');
  assert.equal(health.status(), 200, 'The explicitly provided API is not healthy.');
  recordId = await createSyntheticRecord(api);

  for (const version of ['v1', 'v2']) {
    const pdf = await createPdf(context, version, version === 'v2' ? ocrMarker : null);
    const response = await api.post(`/api/files/${recordId}/documents?importToStudio=true`, {
      multipart: {
        document: {
          name: `fe01-reader-${version}.pdf`,
          mimeType: 'application/pdf',
          buffer: Buffer.from(pdf),
        },
      },
    });
    assert.equal(response.status(), 200, `Could not upload synthetic ${version} PDF.`);
    const body = await response.json();
    assert.ok(body.data?.id, `Upload response did not include a document ID for ${version}.`);
    documentIds.push(String(body.data.id));
  }

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const route of ['preview', 'ocr']) {
      await verifyReaderRoute(page, frontendUrl, recordId, route, documentIds);
      await leaveReader(page);
      assert.deepEqual(
        pageErrors,
        [],
        'Reader raised browser errors during route changes or unmount.',
      );
    }
  }
  if (process.env.RR_SMOKE_OCR === '1' || process.env.RR_SMOKE_OCR_FAILURE === '1') {
    if (process.env.RR_SMOKE_OCR_FAILURE === '1') {
      await verifyOcrFailureAndRecovery(page, frontendUrl, apiUrl, recordId, documentIds.at(-1));
    }
    await verifyOcrRun(page, api, recordId, documentIds.at(-1), ocrMarker);
    await verifyStudioInspector(page, recordId);
    assert.deepEqual(pageErrors, [], 'The OCR and Studio flow raised browser errors.');
  }
} catch (error) {
  failure = error;
} finally {
  if (recordId && api) {
    try {
      const scansResponse = await api.get(`/api/files/${recordId}/scans`);
      assert.ok(scansResponse.ok(), `Could not inspect scans for synthetic record ${recordId}.`);
      const scans = (await scansResponse.json()).data ?? [];
      for (const scan of scans) {
        const scanCleanup = await api.delete(`/api/scans/${scan.id}`);
        assert.ok(scanCleanup.ok(), `Could not remove synthetic scan ${scan.id}.`);
      }
      const recordCleanup = await api.delete(`/api/files/${recordId}`);
      assert.ok(recordCleanup.ok(), `Could not remove synthetic record ${recordId}.`);
    } catch (cleanupError) {
      failure = failure
        ? new AggregateError(
            [failure, cleanupError],
            'Reader smoke failed and fixture cleanup failed.',
          )
        : cleanupError;
    }
  }
  await api?.dispose();
  await context.close();
  await browser.close();
}

if (consoleDiagnostics.length > 0) {
  console.warn('Browser console errors (diagnostic only):', JSON.stringify(consoleDiagnostics));
}
if (failure) throw failure;
console.log('FE-01 reader smoke passed at 1280×720 and 390×844 (preview + OCR, 2 PDF versions).');

async function verifyReaderRoute(page, frontendUrl, recordId, route, documentIds) {
  const routeUrl = new URL(`/files/${recordId}/${route}`, frontendUrl);
  await page.goto(routeUrl.href, { waitUntil: 'domcontentloaded' });

  const versionSelect = page.getByLabel('Document version');
  await versionSelect.waitFor({ state: 'visible', timeout: 30_000 });
  if (route === 'ocr' && page.viewportSize().width < 1024) {
    const textTab = page.getByRole('tab', { name: 'OCR text' });
    await textTab.waitFor({ state: 'visible' });
    assert.equal(await textTab.getAttribute('aria-selected'), 'true');
    const rerun = page.getByRole('button', { name: 'Re-run OCR' });
    await rerun.waitFor({ state: 'visible', timeout: 30_000 });
    const bounds = await rerun.boundingBox();
    assert.ok(
      bounds && bounds.y >= 0 && bounds.y + bounds.height <= page.viewportSize().height,
      'OCR rerun should be reachable in the first mobile viewport.',
    );
  }
  let selectedSource = false;
  for (const [index, documentId] of documentIds.entries()) {
    const versionKey = `document:${documentId}`;
    if ((await versionSelect.inputValue()) !== versionKey) {
      const contentResponse = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname.endsWith(
            `/api/files/${recordId}/documents/${documentId}/content`,
          ),
        { timeout: 30_000 },
      );
      await versionSelect.selectOption(versionKey);
      await page.waitForURL((url) => url.searchParams.get('v') === versionKey, {
        timeout: 10_000,
      });
      const response = await contentResponse;
      assert.equal(response.status(), 200, `${route} did not load the selected PDF version.`);
      selectedSource = true;
    }
    await page.waitForFunction(
      (key) =>
        globalThis.document.querySelector('select[aria-label="Document version"]')?.value === key,
      versionKey,
      { timeout: 10_000 },
    );
    const pageTab = page.getByRole('tab', { name: 'Page' });
    if (await pageTab.isVisible()) await pageTab.click();
    await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
    assert.equal(await page.locator('canvas').count(), 1, `${route} should render one PDF page.`);
    const next = page.getByRole('button', { name: 'Next page' });
    await next.waitFor({ state: 'visible' });
    await waitForNextEnabled(page);
    await next.click();
    await page.waitForURL((url) => url.searchParams.get('p') === '2', { timeout: 10_000 });
    await waitForPageNumber(page, 2);
    await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
    assert.equal(
      await versionSelect.inputValue(),
      versionKey,
      `${route} page navigation changed source.`,
    );
    await waitForNextEnabled(page);
    await next.click();
    await page.waitForURL((url) => url.searchParams.get('p') === '3', { timeout: 10_000 });
    await waitForPageNumber(page, 3);
    await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForFunction(
      () => globalThis.document.querySelector('button[aria-label="Next page"]')?.disabled === true,
      undefined,
      { timeout: 10_000 },
    );
    if (index < documentIds.length - 1) {
      const previous = page.getByRole('button', { name: 'Previous page' });
      await previous.click();
      await waitForPageNumber(page, 2);
      await previous.click();
      await page.waitForURL((url) => url.searchParams.get('p') === null, { timeout: 10_000 });
      await waitForNextEnabled(page);
    }
  }
  assert.ok(selectedSource, `${route} did not change to another document version.`);
}

async function verifyOcrRun(page, api, recordId, documentId, ocrMarker) {
  const route = new URL(`/files/${recordId}/ocr`, frontendUrl);
  route.searchParams.set('v', `document:${documentId}`);
  route.searchParams.set('p', '2');
  await page.goto(route.href, { waitUntil: 'domcontentloaded' });
  const rerun = page.getByRole('button', { name: 'Re-run OCR', exact: true });
  const accepted = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname ===
        `/api/files/${recordId}/documents/${documentId}/ocr/jobs`,
  );
  await rerun.click();
  const acceptedResponse = await accepted;
  assert.equal(acceptedResponse.status(), 202, 'The OCR job was not accepted.');
  const acceptedJobId = (await acceptedResponse.json()).data?.id;
  assert.ok(acceptedJobId, 'The accepted OCR job response did not include a job ID.');
  assert.match(String(acceptedJobId), /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
  const completedJob = await waitForOcrJob(api, recordId, documentId, acceptedJobId);
  assert.equal(completedJob.status, 'Completed', 'The accepted OCR job did not complete.');
  assert.equal(completedJob.pagesBlank, 1, 'The routed OCR fixture should contain one blank page.');
  await page.getByText('OCR complete', { exact: true }).waitFor({ timeout: 90_000 });
  await page.getByText('3 / 3 pages processed', { exact: true }).waitFor();

  const snapshotResponse = await api.get(
    `/api/files/${recordId}/documents/${documentId}/ocr/snapshot`,
  );
  assert.equal(snapshotResponse.status(), 200, 'Could not read the persisted OCR snapshot.');
  const snapshot = (await snapshotResponse.json()).data;
  const pageTwoText = snapshot?.pages?.['2'];
  assert.equal(typeof pageTwoText, 'string', 'The OCR snapshot did not persist page 2 text.');
  const normalizedMarker = normalizeOcrText(ocrMarker);
  assert.ok(
    normalizeOcrText(pageTwoText).includes(normalizedMarker),
    'The persisted page 2 OCR text did not include its unique fixture marker.',
  );

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('OCR complete', { exact: true }).waitFor();
  const textPanel = page.locator('#reader-text-panel');
  await page.waitForFunction(
    (marker) => {
      const panel = globalThis.document.querySelector('#reader-text-panel');
      return panel?.innerText.replace(/[^a-z0-9]/gi, '').toUpperCase().includes(marker);
    },
    normalizedMarker,
    { timeout: 30_000 },
  );
  assert.ok(await textPanel.isVisible(), 'Saved OCR text was not visible after reload.');
}

async function verifyOcrFailureAndRecovery(page, frontendUrl, apiUrl, recordId, documentId) {
  const jobsUrl = new URL(
    `/api/files/${recordId}/documents/${documentId}/ocr/jobs`,
    apiUrl,
  ).href;
  const routePattern = `${jobsUrl}*`;
  const syntheticJobId = randomUUID();
  let failedJobReturned = false;
  const interceptFirstJob = async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.pathname.endsWith('/latest') && route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: null }),
      });
      return;
    }
    if (route.request().method() === 'POST' && !failedJobReturned) {
      failedJobReturned = true;
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: syntheticJobId,
            fileId: Number(recordId),
            documentId: Number(documentId),
            sourceVersion: 2,
            engine: 'controlled-smoke-fixture',
            languages: null,
            model: null,
            status: 'Failed',
            stage: 'Failed',
            requestedAt: '2026-01-01T00:00:00.000Z',
            startedAt: '2026-01-01T00:00:00.000Z',
            finishedAt: '2026-01-01T00:00:00.000Z',
            totalPages: 3,
            pagesCompleted: 0,
            pagesSucceeded: 0,
            pagesBlank: 0,
            pagesFailed: 0,
            pageOutcomes: [],
            resultRevision: null,
            failureCode: 'controlled_smoke_failure',
          },
        }),
      });
      return;
    }
    await route.continue();
  };
  await page.route(routePattern, interceptFirstJob);
  try {
    const route = new URL(`/files/${recordId}/ocr`, frontendUrl);
    route.searchParams.set('v', `document:${documentId}`);
    route.searchParams.set('p', '2');
    await page.goto(route.href, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Re-run OCR', exact: true }).click();
    assert.ok(failedJobReturned, 'The controlled OCR failure was not intercepted.');
    await page
      .getByText('OCR failed. You can retry.', { exact: true })
      .waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Re-run OCR', exact: true }).waitFor({ state: 'visible' });

    await waitForNextEnabled(page);
    const next = page.getByRole('button', { name: 'Next page' });
    await next.click();
    await page.waitForURL((url) => url.searchParams.get('p') === '3', { timeout: 10_000 });
    await waitForPageNumber(page, 3);
    const previous = page.getByRole('button', { name: 'Previous page' });
    await previous.click();
    await page.waitForURL((url) => url.searchParams.get('p') === '2', { timeout: 10_000 });
    await waitForPageNumber(page, 2);
  } finally {
    await page.unroute(routePattern, interceptFirstJob);
  }
}

function normalizeOcrText(text) {
  return text.replace(/[^a-z0-9]/gi, '').toUpperCase();
}

async function waitForOcrJob(api, recordId, documentId, jobId) {
  const deadline = Date.now() + 90_000;
  const jobUrl = `/api/files/${recordId}/documents/${documentId}/ocr/jobs/${jobId}`;
  while (Date.now() < deadline) {
    const response = await api.get(jobUrl);
    assert.equal(response.status(), 200, `Could not inspect accepted OCR job ${jobId}.`);
    const job = (await response.json()).data;
    assert.ok(job, `Accepted OCR job ${jobId} was not found.`);
    assert.equal(String(job.id).toLowerCase(), String(jobId).toLowerCase());
    if (job.status === 'Completed' || job.status === 'Failed') return job;
    assert.ok(
      job.status === 'Queued' || job.status === 'Running',
      `Accepted OCR job ${jobId} had unexpected status ${job.status}.`,
    );
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  assert.fail(`Accepted OCR job ${jobId} did not finish within 90 seconds.`);
}

async function verifyStudioInspector(page, recordId) {
  const route = new URL(`/files/${recordId}/studio`, frontendUrl);
  await page.goto(route.href, { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('button', { name: /Open page 1, version / })
    .first()
    .click({ timeout: 90_000 });
  await page.getByRole('button', { name: 'OCR text', exact: true }).click();
  await page.getByRole('button', { name: 'Hide OCR' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Re-run page OCR' }).click();
  await page.getByText('OCR complete', { exact: true }).waitFor({ timeout: 90_000 });
}

async function waitForNextEnabled(page) {
  await page.waitForFunction(
    () => globalThis.document.querySelector('button[aria-label="Next page"]')?.disabled === false,
    undefined,
    { timeout: 30_000 },
  );
}

async function waitForPageNumber(page, number) {
  await page.waitForFunction(
    (value) =>
      globalThis.document.querySelector('input[aria-label="Page number"]')?.value === value,
    String(number),
    { timeout: 10_000 },
  );
}

async function leaveReader(page) {
  const quickNavigation = page.getByRole('navigation', { name: 'Quick navigation' });
  const documentsLink = (await quickNavigation.isVisible())
    ? quickNavigation.getByRole('link', { name: 'Documents' })
    : page.locator('aside').getByRole('link', { name: 'Documents' });
  await documentsLink.waitFor({ state: 'visible' });
  await documentsLink.click();
  await page.waitForURL((url) => url.pathname === '/files', { timeout: 10_000 });
  await page.waitForTimeout(150);
}

async function createSyntheticRecord(api) {
  const suffix = Date.now().toString(36).toUpperCase();
  const response = await api.post('/api/files', {
    data: {
      fileBarcode: `RF-E2E-${suffix}`,
      subject: `FE-01 synthetic reader ${suffix}`,
      department: 'Revenue',
      year: 2026,
      fileType: 'File',
      pincode: '',
      area: '',
      propertyNo: '',
      propertyArea: '',
      dealer: '',
      codalLife: '25 years',
      description: 'Disposable synthetic FE-01 PDF reader fixture.',
    },
  });
  assert.equal(response.status(), 200, 'Could not create the synthetic reader record.');
  const body = await response.json();
  assert.ok(body.data?.id, 'Record response did not include an ID.');
  return String(body.data.id);
}

async function createPdf(context, version, pageTwoMarker = null) {
  const fixture = await context.newPage();
  const pages = [1, 2, 3]
    .map(
      (page) =>
        page === 3 && version === 'v2'
          ? '<section class="blank-page"></section>'
          : `<section><h1>FE-01 ${version.toUpperCase()} · page ${page}</h1>` +
            `<p>Distinct reader fixture ${version} page ${page}.</p>` +
            (page === 2 && pageTwoMarker ? `<p>${pageTwoMarker}</p>` : '') +
            `<p lang="hi">हिंदी नमूना पृष्ठ ${page}</p></section>`,
    )
    .join('');
  await fixture.setContent(
    `<html lang="en"><head><meta charset="utf-8"><style>` +
      `@page{size:A4;margin:22mm}body{font:18pt sans-serif}` +
      `section{break-after:page}section:last-child{break-after:auto}` +
      `.blank-page{height:245mm}` +
      `</style></head><body>${pages}</body></html>`,
  );
  const pdf = await fixture.pdf({ preferCSSPageSize: true, printBackground: true });
  await fixture.close();
  return pdf;
}

function required(name) {
  const value = process.env[name]?.trim();
  assert.ok(
    value,
    `Set ${name} to run this smoke against an explicitly selected disposable target.`,
  );
  return value;
}

function requiredUrl(name) {
  const value = new URL(required(name));
  assert.ok(
    ['localhost', '127.0.0.1', '[::1]', '::1'].includes(value.hostname),
    `${name} must use a loopback host; production and remote APIs are not supported.`,
  );
  return value;
}
