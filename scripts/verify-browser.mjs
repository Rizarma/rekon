import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';
import { preview } from 'vite';

import {
  buildBcaStatementPdf,
  buildForeignBankPdf,
  buildGoPayStatementPdf,
  buildGojekOrderHistoryPdf,
  buildImageOnlyPdf,
  buildTahapanStatementPdf,
} from '../tests/support/pdf-fixture.mjs';
import {
  buildBcaFixture,
  buildGojekFixture,
  buildGoPayFixture,
  buildSeaBankFixture,
} from '../tests/support/six-source-fixtures.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const distIndex = path.join(repoRoot, 'dist', 'index.html');
const distHeaders = path.join(repoRoot, 'dist', '_headers');

function loadPreviewHeaders() {
  assert.ok(existsSync(distHeaders), 'dist/_headers is missing. Run "pnpm run build" first.');
  const headers = {};
  let route = null;
  for (const rawLine of readFileSync(distHeaders, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (/^\s/.test(line)) {
      assert.equal(route, '/*', `Headers for route ${route ?? '(none)'} are not supported.`);
      const colon = line.indexOf(':');
      assert.ok(colon > 0, `Invalid header line: ${line}`);
      const name = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      assert.ok(name && value, `Empty header name or value: ${line}`);
      headers[name] = value;
    } else {
      route = line.trim();
    }
  }
  assert.match(
    headers['content-security-policy'] ?? '',
    /default-src 'self'/,
    'dist/_headers must contain the strict Content-Security-Policy.',
  );
  return headers;
}

async function installCspTracking(context) {
  const violations = [];
  await context.exposeBinding('__rekonCspViolation', (source, violation) => {
    violations.push({ ...violation, pageUrl: source.page?.url() ?? null });
  });
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const violation = {
        directive: event.effectiveDirective || event.violatedDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
        sample: event.sample,
      };
      if (typeof window.__rekonCspViolation === 'function') {
        void window.__rekonCspViolation(violation);
      }
    });
  });
  return violations;
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate));
}

function rp(amount) {
  return Math.round(amount * 100);
}

function normalize(text) {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

async function textList(locator) {
  return (await locator.allTextContents()).map(normalize);
}

function cardByFile(page, fileName) {
  return page.locator('.result-card').filter({ has: page.locator('h3', { hasText: fileName }) });
}

async function waitForCards(page, count) {
  await page.waitForFunction(
    (expected) => document.querySelectorAll('.result-card').length === expected,
    count,
    { timeout: 45000 },
  );
}

async function waitForIdle(page) {
  await page.waitForFunction(() => document.querySelector('.dropzone')?.disabled === false, null, {
    timeout: 45000,
  });
}

async function activeText(page) {
  return page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
}

async function waitForHome(page) {
  await page.waitForSelector('#home-heading', { timeout: 15000 });
}

async function waitForRailTransitions(page) {
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.sy-rail__item')].every((element) =>
        element.getAnimations().every((animation) => animation.playState !== 'running'),
      ),
    null,
    { timeout: 2000 },
  );
}

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyWidth: document.body.scrollWidth,
  }));
  assert.ok(
    overflow.scrollWidth <= overflow.innerWidth + 1,
    `${label}: horizontal page overflow (${overflow.scrollWidth} > ${overflow.innerWidth}).`,
  );
  assert.ok(
    overflow.bodyWidth <= overflow.innerWidth + 1,
    `${label}: body horizontal overflow (${overflow.bodyWidth} > ${overflow.innerWidth}).`,
  );
}

async function assertNoGradients(page, label) {
  const issues = await page.evaluate(() => {
    const problems = [];
    const style = getComputedStyle(document.body);
    if (style.backgroundImage !== 'none') problems.push('body background-image');
    const elements = [
      document.body,
      ...document.querySelectorAll('.rk--sinyal, .rk--sinyal *, dialog, dialog *'),
    ];
    for (const element of elements) {
      if (element.closest('svg')) continue;
      for (const pseudo of [null, '::before', '::after']) {
        const computed = getComputedStyle(element, pseudo);
        if (
          /gradient\(/i.test(computed.backgroundImage) ||
          /gradient\(/i.test(computed.borderImageSource) ||
          /gradient\(/i.test(computed.maskImage ?? '')
        ) {
          problems.push(
            `${element.tagName}.${element.className || ''}${pseudo ?? ''}: gradient in computed style`,
          );
        }
      }
    }
    if (document.querySelector('linearGradient, radialGradient')) problems.push('SVG gradient');
    return problems;
  });
  assert.deepEqual(issues, [], `${label}: gradients are not allowed.`);
}

async function assertContrast(page, label) {
  await waitForRailTransitions(page);
  const issues = await page.evaluate(() => {
    const parse = (value) => {
      const match = /rgba?\(([^)]+)\)/.exec(value);
      if (!match) return null;
      const parts = match[1]
        .split(/[,/\s]+/)
        .filter(Boolean)
        .map(Number);
      if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return null;
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    };
    const composite = (top, bottom) => {
      const alpha = top.a + bottom.a * (1 - top.a);
      if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
      return {
        r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / alpha,
        g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / alpha,
        b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / alpha,
        a: alpha,
      };
    };
    const channel = (value) => {
      const normalized = value / 255;
      return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (color) =>
      0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
    const ratio = (a, b) => {
      const l1 = luminance(a);
      const l2 = luminance(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const visible = (element) => {
      if (!(element instanceof HTMLElement)) return false;
      if (element.closest('[aria-hidden="true"], .sr-only')) return false;
      if (element.getClientRects().length === 0) return false;
      const style = getComputedStyle(element);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      if (element.matches(':disabled') || element.closest(':disabled')) return false;
      return true;
    };
    const backgroundBehind = (element) => {
      const chain = [];
      let current = element;
      while (current) {
        chain.push(current);
        current = current.parentElement;
      }
      chain.reverse();
      let base = { r: 9, g: 11, b: 14, a: 1 };
      for (const node of chain) {
        const bg = parse(getComputedStyle(node).backgroundColor);
        if (bg && bg.a > 0) base = composite(bg, base);
      }
      return base;
    };
    const problems = [];
    const scope = document.querySelector('.rk--sinyal');
    if (!scope) return problems;
    const nodes = scope.querySelectorAll(
      'h1,h2,h3,h4,p,span,a,button,label,summary,dt,dd,th,td,li,strong,small,legend,option',
    );
    for (const element of nodes) {
      if (!visible(element)) continue;
      if (element.closest('svg, select')) continue;
      const directText = [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? '')
        .join('')
        .trim();
      if (!directText) continue;
      const style = getComputedStyle(element);
      const foreground = parse(style.color);
      if (!foreground) continue;
      if (Number(style.opacity) < 0.99) continue;
      const background = backgroundBehind(element);
      const effectiveFg = composite(foreground, background);
      const contrast = ratio(effectiveFg, background);
      const fontSize = Number.parseFloat(style.fontSize);
      const fontWeight = Number.parseInt(style.fontWeight, 10) || 400;
      const large = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      const required = large ? 3 : 4.5;
      if (contrast + 0.02 < required) {
        problems.push(
          `${element.tagName}.${element.className || ''} "${directText.slice(0, 32)}" contrast ${contrast.toFixed(2)} < ${required}`,
        );
      }
    }
    return problems;
  });
  assert.deepEqual(issues, [], `${label}: text contrast must meet WCAG AA.`);
}

async function assertTouchTargets(page, label, selectors) {
  const issues = await page.evaluate((selectors) => {
    const problems = [];
    for (const selector of selectors) {
      for (const element of document.querySelectorAll(selector)) {
        if (!(element instanceof HTMLElement)) continue;
        if (element.getClientRects().length === 0) continue;
        if (element.matches(':disabled') || element.closest(':disabled')) continue;
        const rect = element.getBoundingClientRect();
        if (rect.height < 43.5) {
          problems.push(
            `${selector} "${(element.textContent ?? '').trim().slice(0, 24)}" height ${rect.height.toFixed(1)}px`,
          );
        }
        if (rect.width < 43.5 && selector !== '.sy-bottomnav__item') {
          problems.push(
            `${selector} "${(element.textContent ?? '').trim().slice(0, 24)}" width ${rect.width.toFixed(1)}px`,
          );
        }
      }
    }
    return problems;
  }, selectors);
  assert.deepEqual(issues, [], `${label}: touch targets must be at least 44px.`);
}

function readStoreDump(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('rekon');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const names = ['reports', 'rules', 'meta'];
          const tx = db.transaction(names, 'readonly');
          const out = {};
          tx.oncomplete = () => {
            db.close();
            resolve(out);
          };
          tx.onabort = () => reject(tx.error);
          for (const name of names) {
            const request = tx.objectStore(name).getAll();
            request.onsuccess = () => {
              out[name] = request.result;
            };
          }
        };
      }),
  );
}

async function assertNoPdfBytesInDump(page, dump) {
  const serialized = JSON.stringify(dump);
  assert.ok(!serialized.includes('%PDF'), 'PDF bytes must not be stored in IndexedDB.');
  assert.ok(!serialized.includes('JVBERi0'), 'Base64 PDF bytes must not be stored.');
  assert.ok(!serialized.includes('data:application/pdf'), 'PDF data URLs must not be stored.');
  assert.ok(!serialized.includes('"arrayBuffer"'), 'Binary buffers must not be stored.');
  assert.ok(!serialized.includes('"Uint8Array"'), 'Byte arrays must not be stored.');
  assert.ok(!serialized.includes('"Blob"'), 'Blobs must not be stored.');
  const findings = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('rekon');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const names = ['reports', 'rules', 'meta'];
          const tx = db.transaction(names, 'readonly');
          const out = {};
          tx.oncomplete = () => {
            db.close();
            const found = [];
            const seen = new WeakSet();
            const hasPdfHeader = (bytes) => {
              for (let index = 0; index <= bytes.length - 4; index += 1) {
                if (
                  bytes[index] === 0x25 &&
                  bytes[index + 1] === 0x50 &&
                  bytes[index + 2] === 0x44 &&
                  bytes[index + 3] === 0x46
                ) {
                  return true;
                }
              }
              return false;
            };
            const scan = (value, location, depth = 0) => {
              if (value === null || value === undefined) return;
              if (typeof value === 'string') {
                if (value.includes('%PDF')) found.push(`${location}: %PDF text`);
                if (value.includes('JVBERi0')) found.push(`${location}: base64 PDF`);
                if (value.includes('data:application/pdf')) found.push(`${location}: PDF data URL`);
                return;
              }
              if (typeof value !== 'object') return;
              if (value instanceof ArrayBuffer) {
                found.push(
                  `${location}: ${hasPdfHeader(new Uint8Array(value)) ? 'ArrayBuffer PDF bytes' : 'ArrayBuffer'}`,
                );
                return;
              }
              if (ArrayBuffer.isView(value)) {
                const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
                found.push(
                  `${location}: ${hasPdfHeader(bytes) ? 'binary view PDF bytes' : 'binary view'}`,
                );
                return;
              }
              if (typeof Blob !== 'undefined' && value instanceof Blob) {
                found.push(`${location}: Blob`);
                return;
              }
              if (value instanceof Date || value instanceof RegExp) return;
              if (depth > 50 || seen.has(value)) return;
              seen.add(value);
              if (Array.isArray(value)) {
                value.forEach((item, index) => scan(item, `${location}[${index}]`, depth + 1));
                return;
              }
              if (value instanceof Map) {
                for (const item of value.values()) scan(item, `${location}<map>`, depth + 1);
                return;
              }
              for (const [key, item] of Object.entries(value)) {
                scan(item, `${location}.${key}`, depth + 1);
              }
            };
            for (const name of names) scan(out[name], name);
            resolve(found);
          };
          tx.onabort = () => reject(tx.error);
          for (const name of names) {
            const request = tx.objectStore(name).getAll();
            request.onsuccess = () => {
              out[name] = request.result;
            };
          }
        };
      }),
  );
  assert.deepEqual(findings, [], 'Live records must not contain binary PDF data.');
}

async function newTrackedPage(browser, viewport) {
  const context = await browser.newContext({ viewport });
  const cspViolations = await installCspTracking(context);
  const page = await context.newPage();
  const tracker = {
    requests: [],
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    failedResponses: [],
  };
  page.on('request', (request) => tracker.requests.push({ url: request.url() }));
  page.on('requestfailed', (request) =>
    tracker.failedRequests.push(`${request.url()} (${request.failure()?.errorText ?? 'failed'})`),
  );
  page.on('response', (response) => {
    if (response.status() >= 400) {
      tracker.failedResponses.push(`${response.status()} ${response.url()}`);
    }
  });
  page.on('console', (message) => {
    if (message.type() === 'error') tracker.consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => tracker.pageErrors.push(error.message));
  return { context, page, cspViolations, tracker };
}

function assertCleanRuntime(tracker, cspViolations, origin, label) {
  assert.deepEqual(cspViolations, [], `${label}: CSP violations.`);
  assert.deepEqual(tracker.consoleErrors, [], `${label}: console errors.`);
  assert.deepEqual(tracker.pageErrors, [], `${label}: page errors.`);
  assert.deepEqual(tracker.failedRequests, [], `${label}: failed requests.`);
  assert.deepEqual(tracker.failedResponses, [], `${label}: failed responses.`);
  for (const request of tracker.requests) {
    const url = new URL(request.url);
    if (url.protocol === 'data:' || url.protocol === 'blob:') continue;
    assert.equal(url.origin, origin, `${label}: request left the local origin: ${request.url}`);
  }
}

async function main() {
  assert.ok(existsSync(distIndex), 'dist/index.html is missing. Run "pnpm run build" first.');
  const executablePath = findBrowser();
  if (!executablePath) {
    console.error('Chromium/Chrome was not found. Set CHROME_PATH and run again.');
    process.exitCode = 2;
    return;
  }

  const workDir = path.join(tmpdir(), 'rekon-browser-check');
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const fixtures = new Map([
    ['laporan-bca-sintetis.pdf', buildBcaStatementPdf()],
    ['gopay-sintetis.pdf', buildGoPayStatementPdf()],
    ['gojek-sintetis.pdf', buildGojekOrderHistoryPdf()],
    ['selisih-saldo-sintetis.pdf', buildBcaStatementPdf({ closingBalance: '9,999,999.00' })],
    ['tanpa-saldo-sintetis.pdf', buildBcaStatementPdf({ omitBalances: true })],
    ['pindai-sintetis.pdf', buildImageOnlyPdf()],
    [
      'terkunci-sintetis.pdf',
      buildBcaStatementPdf({ encrypt: { userPassword: 'sandi-sintetis' } }),
    ],
    ['bank-lain-sintetis.pdf', buildForeignBankPdf()],
    ['rusak-sintetis.pdf', new TextEncoder().encode('ini bukan PDF, hanya teks sintetis')],
    ['drop-sintetis.pdf', buildTahapanStatementPdf({ currency: 'SGD' })],
    ['keyboard-sintetis.pdf', buildTahapanStatementPdf({ currency: 'USD' })],
    [
      'home-bca-des-sintetis.pdf',
      buildBcaFixture({
        periodLabel: 'DESEMBER 2026',
        openingMinor: rp(6_470_000),
        rows: [
          { date: '2026-12-01', description: 'GAJI DESEMBER SINTETIS', minor: rp(8_000_000) },
          {
            date: '2026-12-04',
            description: 'TRANSFER KE REK-SEABANK-01',
            minor: -rp(300_000),
          },
          { date: '2026-12-04', description: 'ADMIN TRANSFER', minor: -rp(2_500) },
          { date: '2026-12-06', description: 'KOPI DESEMBER SINTETIS', minor: -rp(45_000) },
          { date: '2026-12-08', description: 'TARIK TUNAI ATM', minor: -rp(200_000) },
        ],
      }),
    ],
    [
      'home-seabank-des-sintetis.pdf',
      buildSeaBankFixture({
        openingMinor: rp(1_000_000),
        rows: [{ date: '2026-12-04', description: 'TERIMA TRANSFER BCA', minor: rp(300_000) }],
      }),
    ],
    [
      'review-dup-a.pdf',
      buildBcaFixture({
        periodLabel: 'DESEMBER 2026',
        openingMinor: rp(1_000_000),
        rows: [{ date: '2026-12-12', description: 'KOPI DUPLIKAT SINTETIS', minor: -rp(45_000) }],
      }),
    ],
    [
      'review-dup-b.pdf',
      buildBcaFixture({
        periodLabel: 'DESEMBER 2026',
        openingMinor: rp(2_000_000),
        rows: [
          { date: '2026-12-12', description: 'KOPI DUPLIKAT SINTETIS', minor: -rp(45_000) },
          { date: '2026-12-13', description: 'SETORAN TAMBAHAN SINTETIS', minor: rp(100_000) },
        ],
      }),
    ],
    [
      'review-gopay.pdf',
      buildGoPayFixture({
        account: 'GoPay Saldo',
        openingMinor: rp(100_000),
        rows: [
          {
            date: '2026-12-12',
            time: '19:02',
            method: 'GoPay',
            description: 'PEMBAYARAN QRIS KEDAI CONTOH',
            minor: -rp(78_500),
            id: 'GP-REVIEW-0001',
          },
        ],
      }),
    ],
    [
      'review-gojek.pdf',
      buildGojekFixture({
        orders: [
          {
            date: '2026-12-12',
            time: '19:05',
            service: 'GoFood',
            method: 'GoPay',
            description: 'Merchant Berbeda',
            totalMinor: rp(78_500),
            externalId: 'ORD-REVIEW-001',
          },
        ],
      }),
    ],
    [
      'review-transfer.pdf',
      buildBcaFixture({
        periodLabel: 'DESEMBER 2026',
        openingMinor: rp(2_000_000),
        rows: [
          {
            date: '2026-12-15',
            description: 'TRANSFER KE REK-CONTOH-77 A/N REKENING CONTOH B',
            minor: -rp(500_000),
          },
        ],
      }),
    ],
  ]);
  for (const [name, bytes] of fixtures) writeFileSync(path.join(workDir, name), bytes);

  const previewHeaders = loadPreviewHeaders();
  let server;
  let browser;

  try {
    server = await preview({
      root: repoRoot,
      preview: { host: '127.0.0.1', port: 4173, strictPort: true, headers: previewHeaders },
    });
    const url = server.resolvedUrls?.local?.[0] ?? 'http://127.0.0.1:4173/';
    const origin = new URL(url).origin;
    const reportsUrl = new URL('reports', url).href;
    browser = await chromium.launch({ executablePath, headless: true });

    /* ---------- Desktop: first visit opens Home, then Reports empty ---------- */
    const desktop = await newTrackedPage(browser, { width: 1440, height: 1000 });
    const page = desktop.page;
    const initialResponse = await page.goto(url, { waitUntil: 'networkidle' });
    assert.ok(initialResponse, 'The initial page should open.');
    const responseHeaders = initialResponse.headers();
    for (const [name, value] of Object.entries(previewHeaders)) {
      assert.equal(
        responseHeaders[name],
        value,
        `Header ${name} from dist/_headers was not served.`,
      );
    }

    assert.equal(await page.getAttribute('html', 'lang'), 'en');
    await waitForHome(page);
    assert.equal(normalize(await page.locator('#home-heading').innerText()), 'Monthly overview');
    assert.equal(await page.evaluate(() => window.location.pathname), '/');
    assert.equal(await page.evaluate(() => window.location.hash), '');
    await page.waitForSelector('[data-empty-state="no-reports"]');
    assert.equal(await page.locator('.sy-top__copy .sy-eyebrow').count(), 0);
    const railLabels = await textList(page.locator('.sy-rail__item > span:first-of-type'));
    assert.deepEqual(railLabels, ['Home', 'Cashflow', 'Transactions', 'Reports']);
    assert.equal(
      await page.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      './',
    );
    assert.equal(await page.locator('.sy-inbox-btn').count(), 0);
    assert.equal(await page.locator('.sy-nav-badge').count(), 0);
    assert.equal(
      await page.locator('.sy-rail__item[href="transactions"]').getAttribute('aria-label'),
      null,
    );
    assert.equal(await page.locator('.sy-bottomnav').isVisible(), false);

    await page.locator('[data-empty-state="no-reports"] a.sy-btn--primary').click();
    await page.waitForSelector('#laporan-heading');
    await waitForIdle(page);
    assert.equal(await page.evaluate(() => window.location.pathname), '/reports');
    assert.equal(await page.evaluate(() => window.location.hash), '');
    assert.equal(normalize(await page.locator('#laporan-heading').innerText()), 'Reports');
    assert.equal(
      await page.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      'reports',
    );
    await page.evaluate(() => window.history.back());
    await waitForHome(page);
    assert.equal(await page.evaluate(() => window.location.pathname), '/');
    assert.equal(await page.locator('[data-empty-state="no-reports"]').count(), 1);
    await page.evaluate(() => window.history.forward());
    await page.waitForSelector('#laporan-heading');
    await waitForIdle(page);
    assert.equal(await page.evaluate(() => window.location.pathname), '/reports');
    const emptyText = normalize(await page.locator('.sy-content').innerText());
    for (const snippet of [
      'LOCAL STATEMENT READER',
      'Read statements straight from PDF.',
      'Choose or drop PDFs here',
      'Choose files',
      'PDFs never leave this device.',
      'WHAT REKON SHOWS',
      'Transactions read',
      'Source for every row',
      'Balance check',
      'Stored in this browser',
      'No stored data yet.',
    ]) {
      assert.ok(emptyText.includes(snippet), `Empty Reports should contain: ${snippet}`);
    }
    assert.equal(await page.locator('.storage-action').isDisabled(), true);
    assert.equal(await page.locator('.result-card').count(), 0);
    await assertNoHorizontalOverflow(page, 'Desktop Reports empty');
    await assertNoGradients(page, 'Desktop Reports empty');
    await assertContrast(page, 'Desktop Reports empty');
    await page.screenshot({
      path: path.join(workDir, 'rekon-reports-empty-desktop.png'),
      fullPage: true,
    });

    await page.goto(new URL('laporan', url).href, { waitUntil: 'networkidle' });
    await page.waitForSelector('#laporan-heading');
    await waitForIdle(page);
    assert.equal(await page.evaluate(() => window.location.pathname), '/reports');

    for (const legacyPath of ['money-flow', '#/money-flow', 'peta']) {
      await page.goto(new URL(legacyPath, url).href, { waitUntil: 'networkidle' });
      await page.waitForSelector('#peta-heading');
      assert.equal(await page.evaluate(() => window.location.pathname), '/cashflow');
      assert.equal(await page.evaluate(() => window.location.hash), '');
      assert.equal(normalize(await page.locator('#peta-heading').innerText()), 'Cashflow');
      await page.locator('.sy-rail__item[href="reports"]').click();
      await page.waitForSelector('#laporan-heading');
      await waitForIdle(page);
    }

    // Transactions default, tab URL replacement, and Back/Forward across pages.
    await page.goto(reportsUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('#laporan-heading');
    await waitForIdle(page);
    await page.locator('.sy-rail__item[href="transactions"]').click();
    await page.waitForSelector('#transaksi-heading');
    assert.equal(await page.evaluate(() => window.location.pathname), '/transactions');
    assert.equal(await page.evaluate(() => window.location.search), '');
    assert.equal(
      await page.locator('#transactions-mode-table').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(await page.locator('#transactions-panel-table').count(), 1);
    const tabHistoryLength = await page.evaluate(() => window.history.length);
    await page.locator('#transactions-mode-decision').click();
    await page.waitForSelector('#transactions-panel-decision');
    assert.equal(await page.evaluate(() => window.location.search), '?mode=decisions');
    assert.equal(
      await page.locator('#transactions-mode-decision').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(await page.locator('#review-tab-pending').getAttribute('aria-selected'), 'true');
    assert.equal(await page.evaluate(() => window.history.length), tabHistoryLength);
    await page.locator('#transactions-mode-table').click();
    await page.waitForSelector('#transactions-panel-table');
    assert.equal(await page.evaluate(() => window.location.search), '');
    assert.equal(await page.evaluate(() => window.history.length), tabHistoryLength);
    await page.evaluate(() => window.history.back());
    await page.waitForSelector('#laporan-heading');
    assert.equal(await page.evaluate(() => window.location.pathname), '/reports');
    await page.evaluate(() => window.history.forward());
    await page.waitForSelector('#transaksi-heading');
    assert.equal(await page.evaluate(() => window.location.pathname), '/transactions');
    assert.equal(
      await page.locator('#transactions-mode-table').getAttribute('aria-selected'),
      'true',
    );

    for (const legacyPath of ['reviews', 'tinjauan', '#/reviews', '#/tinjauan']) {
      await page.goto(new URL(legacyPath, url).href, { waitUntil: 'networkidle' });
      await page.waitForSelector('#transaksi-heading');
      assert.equal(
        await page.evaluate(() => window.location.pathname),
        '/transactions',
        legacyPath,
      );
      assert.equal(
        await page.evaluate(() => window.location.search),
        '?mode=decisions',
        legacyPath,
      );
      assert.equal(await page.evaluate(() => window.location.hash), '', legacyPath);
      assert.equal(normalize(await page.locator('#transaksi-heading').innerText()), 'Transactions');
      assert.equal(await page.locator('#tinjauan-heading').count(), 0);
      assert.equal(await page.locator('.sy-inbox-btn').count(), 0);
      assert.equal(
        await page.locator('#transactions-mode-decision').getAttribute('aria-selected'),
        'true',
      );
      assert.equal(await page.locator('#review-tab-pending').getAttribute('aria-selected'), 'true');
      assert.equal(
        await page.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
        'transactions',
      );
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('#transactions-panel-decision');
      assert.equal(await page.evaluate(() => window.location.search), '?mode=decisions');
      assert.equal(
        await page.locator('#transactions-mode-decision').getAttribute('aria-selected'),
        'true',
      );
    }

    // A legacy Reviews navigation is replaced in history, so Back returns to Reports.
    await page.goto(reportsUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('#laporan-heading');
    await waitForIdle(page);
    await page.goto(new URL('reviews', url).href, { waitUntil: 'networkidle' });
    await page.waitForSelector('#transactions-panel-decision');
    await page.evaluate(() => window.history.back());
    await page.waitForSelector('#laporan-heading');
    assert.equal(await page.evaluate(() => window.location.pathname), '/reports');

    // Reports keeps its zero-count decision action disabled.
    const zeroPending = await newTrackedPage(browser, { width: 1200, height: 900 });
    const zeroPendingPage = zeroPending.page;
    await zeroPendingPage.goto(reportsUrl, { waitUntil: 'networkidle' });
    await waitForIdle(zeroPendingPage);
    await zeroPendingPage
      .locator('#pdf-input')
      .setInputFiles([path.join(workDir, 'gopay-sintetis.pdf')]);
    await waitForCards(zeroPendingPage, 1);
    await waitForIdle(zeroPendingPage);
    const zeroStrip = zeroPendingPage.locator('.sy-next-step');
    await zeroStrip.waitFor({ state: 'visible' });
    assert.match(normalize(await zeroStrip.innerText()), /0 need decision/);
    const zeroDecisionButton = zeroStrip.locator('button', { hasText: 'Needs decision (0)' });
    assert.equal(await zeroDecisionButton.count(), 1);
    assert.equal(await zeroDecisionButton.isDisabled(), true);
    assert.equal(await zeroDecisionButton.getAttribute('title'), 'Nothing needs decision.');
    assert.equal(await zeroStrip.locator('a[href="transactions?mode=decisions"]').count(), 0);
    assert.equal(await zeroPendingPage.locator('.sy-nav-badge').count(), 0);
    assert.equal(
      await zeroPendingPage
        .locator('.sy-rail__item[href="transactions"]')
        .getAttribute('aria-label'),
      null,
    );
    assertCleanRuntime(zeroPending.tracker, zeroPending.cspViolations, origin, 'Zero pending flow');
    await zeroPending.context.close();

    /* ---------- Desktop: import synthetic batch ---------- */
    const batchFiles = [
      'laporan-bca-sintetis.pdf',
      'gopay-sintetis.pdf',
      'gojek-sintetis.pdf',
      'selisih-saldo-sintetis.pdf',
      'tanpa-saldo-sintetis.pdf',
      'pindai-sintetis.pdf',
      'terkunci-sintetis.pdf',
      'bank-lain-sintetis.pdf',
      'rusak-sintetis.pdf',
    ].map((name) => path.join(workDir, name));
    await page.locator('#pdf-input').setInputFiles(batchFiles);
    await waitForCards(page, 8);
    await waitForIdle(page);
    assert.equal(await page.locator('.estimate-card').count(), 1);

    assert.deepEqual(await textList(page.locator('.result-card .status-badge')), [
      'Verified',
      'Verified',
      'Needs review',
      'Needs review',
      'Rejected',
      'Rejected',
      'Rejected',
      'Rejected',
    ]);
    for (const title of ['Verified', 'Mismatch', 'Unverified', 'Rejected']) {
      assert.ok(
        (await textList(page.locator('.summary-bucket-head h3'))).includes(title),
        `Batch summary should show ${title}.`,
      );
    }
    assert.match(normalize(await page.locator('.summary-bucket-ok').innerText()), /2 files/);
    assert.match(normalize(await page.locator('.summary-bucket-danger').innerText()), /1 files/);
    assert.match(normalize(await page.locator('.summary-bucket-warning').innerText()), /1 files/);
    assert.match(normalize(await page.locator('.summary-bucket-muted').innerText()), /4 files/);
    const reportsText = normalize(await page.locator('.sy-content').innerText());
    // Spot-check visible English copy.
    for (const snippet of [
      'READ RESULTS',
      'Transactions from your files',
      'Gojek order estimates',
      'OUTSIDE VERIFIED TOTALS',
      'Estimate',
      'Delete report',
      'Page 1',
    ]) {
      assert.ok(reportsText.includes(snippet), `Reports page should contain: ${snippet}`);
    }
    assert.equal(await page.locator('.next-step-strip').count(), 1);
    assert.match(normalize(await page.locator('.next-step-strip').innerText()), /5 reports saved/);
    assert.match(
      normalize(await page.locator('.sy-storage').innerText()),
      /5 reports · \d+ transactions/,
    );

    const dump = await readStoreDump(page);
    assert.equal(dump.reports.length, 5, 'Five reports with transactions should be stored.');
    await assertNoPdfBytesInDump(page, dump);

    await assertNoHorizontalOverflow(page, 'Desktop Reports with data');
    await assertNoGradients(page, 'Desktop Reports with data');
    await assertContrast(page, 'Desktop Reports with data');
    await page.screenshot({
      path: path.join(workDir, 'rekon-reports-desktop.png'),
      fullPage: true,
    });

    /* ---------- PDF picker, mismatch, viewer, unreadable, focus ---------- */
    const validCard = cardByFile(page, 'laporan-bca-sintetis.pdf');
    const firstSource = validCard.locator('.source-page-btn').first();
    await firstSource.click();
    const picker = page.locator('dialog.dialog-picker');
    await picker.waitFor({ state: 'visible' });
    assert.equal(
      normalize(await picker.locator('#picker-title').innerText()),
      'Choose the original PDF again',
    );
    assert.equal(await activeText(page), 'Cancel');
    assert.match(
      normalize(await picker.locator('.dialog-slot--picker').innerText()),
      /Reading files in this browser only/,
    );
    await picker
      .locator('input[type="file"]')
      .setInputFiles(path.join(workDir, 'gopay-sintetis.pdf'));
    await picker.locator('.dialog-error strong', { hasText: 'File does not match' }).waitFor();
    assert.equal(await page.locator('dialog.dialog-viewer[open]').count(), 0);
    await picker
      .locator('input[type="file"]')
      .setInputFiles(path.join(workDir, 'laporan-bca-sintetis.pdf'));
    const viewer = page.locator('dialog.dialog-viewer');
    await viewer.waitFor({ state: 'visible' });
    await page.waitForFunction(
      () =>
        getComputedStyle(document.querySelector('dialog.dialog-viewer canvas')).display === 'block',
      null,
      { timeout: 30000 },
    );
    assert.match(normalize(await viewer.locator('#viewer-status').innerText()), /File matches/);
    assert.match(
      normalize(await viewer.locator('#viewer-status').innerText()),
      /^.*Page \d+ of \d+/,
    );
    await assertNoGradients(page, 'Desktop PDF viewer');
    await viewer.locator('.dialog-actions button', { hasText: 'Close' }).click();
    await viewer.waitFor({ state: 'hidden' });

    await firstSource.click();
    await picker.waitFor({ state: 'visible' });
    await picker
      .locator('input[type="file"]')
      .setInputFiles(path.join(workDir, 'rusak-sintetis.pdf'));
    await picker.locator('.dialog-error strong', { hasText: 'File could not be read' }).waitFor();
    await picker.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await picker.waitFor({ state: 'hidden' });
    assert.match(
      await page.evaluate(() => document.activeElement?.className ?? ''),
      /source-page-btn/,
    );

    /* ---------- Delete one report + focus ---------- */
    const deleteCard = cardByFile(page, 'tanpa-saldo-sintetis.pdf');
    const deleteTrigger = deleteCard.locator('.card-delete');
    await deleteTrigger.click();
    const deleteDialog = page
      .locator('dialog.dialog-danger', { hasText: 'Delete this report?' })
      .first();
    await deleteDialog.waitFor({ state: 'visible' });
    assert.equal(await activeText(page), 'Cancel');
    assert.match(
      normalize(await deleteDialog.locator('.dialog-subject').innerText()),
      /tanpa-saldo-sintetis\.pdf/,
    );
    await assertNoGradients(page, 'Desktop Delete report dialog');
    await assertContrast(page, 'Desktop Delete report dialog');
    await deleteDialog.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await deleteDialog.waitFor({ state: 'hidden' });
    assert.equal(await cardByFile(page, 'tanpa-saldo-sintetis.pdf').count(), 1);
    assert.match(await page.evaluate(() => document.activeElement?.className ?? ''), /card-delete/);

    await deleteTrigger.click();
    await deleteDialog.waitFor({ state: 'visible' });
    await deleteDialog.locator('.dialog-actions button', { hasText: 'Delete report' }).click();
    await deleteDialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () =>
        !document
          .querySelector('.result-card h3')
          ?.textContent?.includes('tanpa-saldo-sintetis.pdf'),
    );
    assert.equal(await cardByFile(page, 'tanpa-saldo-sintetis.pdf').count(), 0);
    assert.match(
      normalize(await page.locator('.sy-storage').innerText()),
      /4 reports · \d+ transactions/,
    );

    /* ---------- Home desktop + returning-user route ---------- */
    await page.locator('.sy-rail__item[href="./"]').click();
    await waitForHome(page);
    assert.equal(
      await page.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      './',
    );
    assert.match(normalize(await page.locator('.home-net-value').innerText()), /^[+-]?Rp/);
    assert.equal(await page.locator('.sy-home-filters').count(), 1);
    assert.equal(await page.locator('.sy-home-filters.sy-filterbar').count(), 0);
    assert.deepEqual(await textList(page.locator('.sy-home-filters .sy-filter-label')), [
      'Currency',
      'Project tag',
    ]);
    assert.equal(await page.locator('.sy-filter-note').count(), 0);
    assert.doesNotMatch(
      normalize(await page.locator('.sy-content').innerText()),
      /Cash flow covers all transactions|Project tag filters Spending only/,
    );
    const homeFilterSurface = await page.locator('.sy-home-filters').evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        background: style.backgroundColor,
        border: style.borderTopWidth,
        padding: style.paddingTop,
      };
    });
    assert.deepEqual(homeFilterSurface, {
      background: 'rgba(0, 0, 0, 0)',
      border: '0px',
      padding: '0px',
    });

    /* ---------- Home desktop: compact provisional totals chip ---------- */
    const provisionalSummary = page.locator('.sy-provisional__summary');
    assert.equal(await provisionalSummary.count(), 1);
    assert.equal(
      await page.locator('.sy-provisional__details').evaluate((node) => node.open),
      false,
    );
    assert.equal(await page.locator('.sy-provisional__panel').isVisible(), false);
    const provisionalMetrics = await page.evaluate(() => {
      const summary = document.querySelector('.sy-provisional__summary');
      const select = document.querySelector('#home-currency');
      const filters = document.querySelector('.sy-home-filters');
      if (!summary || !select || !filters) return null;
      const summaryBox = summary.getBoundingClientRect();
      const selectBox = select.getBoundingClientRect();
      const filtersBox = filters.getBoundingClientRect();
      return {
        height: summaryBox.height,
        bottomDelta: Math.abs(summaryBox.bottom - selectBox.bottom),
        rightDelta: Math.abs(summaryBox.right - filtersBox.right),
      };
    });
    assert.ok(provisionalMetrics, 'Home should render a provisional totals chip.');
    assert.ok(
      provisionalMetrics.height >= 33.5 && provisionalMetrics.height <= 34.5,
      `Provisional chip height should be 34px, got ${provisionalMetrics.height.toFixed(1)}px.`,
    );
    assert.ok(
      provisionalMetrics.bottomDelta < 2,
      'Provisional chip should share the filter row with the Currency dropdown.',
    );
    assert.ok(
      provisionalMetrics.rightDelta < 1,
      'Provisional chip should be right-aligned in the filter row.',
    );
    assert.match(normalize(await provisionalSummary.innerText()), /Provisional totals/);
    const provisionalCount = Number(
      normalize(await page.locator('.sy-provisional__count').innerText()),
    );
    assert.ok(provisionalCount > 0, 'Provisional chip should show the number of reasons.');

    await provisionalSummary.click();
    await page.locator('.sy-provisional__panel').waitFor({ state: 'visible' });
    assert.equal(
      await page.locator('.sy-provisional__details').evaluate((node) => node.open),
      true,
    );
    assert.equal(await page.locator('.sy-provisional__list li').count(), provisionalCount);
    const provisionalPanelText = normalize(
      await page.locator('.sy-provisional__panel').innerText(),
    );
    assert.match(provisionalPanelText, /Some figures may still change/);
    assert.match(provisionalPanelText, /Affected files:/);
    assert.match(provisionalPanelText, /View source reports|Add a report|Open decisions/);
    const provisionalPanelPosition = await page
      .locator('.sy-provisional__panel')
      .evaluate((node) => {
        const panelBox = node.getBoundingClientRect();
        const heroBox = document.querySelector('.sy-hero-row')?.getBoundingClientRect();
        return {
          position: getComputedStyle(node).position,
          overlaysContent: heroBox ? panelBox.bottom > heroBox.top : false,
        };
      });
    assert.equal(provisionalPanelPosition.position, 'absolute');
    assert.equal(
      provisionalPanelPosition.overlaysContent,
      true,
      'Open provisional panel should not push the Home content down.',
    );
    await assertNoGradients(page, 'Desktop Home provisional panel');
    await assertContrast(page, 'Desktop Home provisional panel');
    await page.screenshot({
      path: path.join(workDir, 'rekon-home-desktop-provisional-open.png'),
      fullPage: true,
    });

    await page.keyboard.press('Escape');
    await page.locator('.sy-provisional__panel').waitFor({ state: 'hidden' });
    assert.equal(
      await page.evaluate(() => document.activeElement?.className ?? ''),
      'sy-provisional__summary',
    );

    await provisionalSummary.focus();
    await page.keyboard.press('Enter');
    await page.locator('.sy-provisional__panel').waitFor({ state: 'visible' });
    await page.locator('#home-heading').click();
    await page.locator('.sy-provisional__panel').waitFor({ state: 'hidden' });
    await provisionalSummary.focus();
    await page.keyboard.press('Space');
    await page.locator('.sy-provisional__panel').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('.sy-provisional__panel').waitFor({ state: 'hidden' });

    await assertNoHorizontalOverflow(page, 'Desktop Home');
    await assertNoGradients(page, 'Desktop Home');
    await assertContrast(page, 'Desktop Home');
    await page.screenshot({ path: path.join(workDir, 'rekon-home-desktop.png'), fullPage: true });

    await page.goto(url, { waitUntil: 'networkidle' });
    await waitForHome(page);
    assert.equal(await page.evaluate(() => window.location.pathname), '/');
    assert.equal(await page.evaluate(() => window.location.hash), '');
    assert.equal(await page.locator('#home-heading').count(), 1);
    await page.locator('.sy-rail__item[href="reports"]').click();
    await page.waitForSelector('#laporan-heading');
    await waitForIdle(page);
    await waitForCards(page, 3);
    assert.equal(await page.locator('.estimate-card').count(), 1);
    assert.equal(await cardByFile(page, 'laporan-bca-sintetis.pdf').count(), 1);
    await firstSource.click();
    await picker.waitFor({ state: 'visible' });
    assert.match(
      normalize(await picker.locator('#picker-body').innerText()),
      /Source pages are not stored/,
    );
    await picker.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await picker.waitFor({ state: 'hidden' });

    /* ---------- Transactions desktop: filters, evidence, Category & Project tag ---------- */
    await page.locator('.sy-rail__item[href="transactions"]').click();
    await page.waitForSelector('#transaksi-heading');
    await page.waitForSelector('.sy-tx-table tr.tx-row');
    assert.equal(normalize(await page.locator('#transaksi-heading').innerText()), 'Transactions');
    assert.match(
      normalize(await page.locator('.sy-page-lead').innerText()),
      /Every transaction Rekon counts, with source evidence and pending decisions you can resolve\./,
    );
    assert.equal(
      await page.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      'transactions',
    );
    assert.deepEqual(await textList(page.locator('.sy-filterbar .sy-filter-label')), [
      'Month',
      'Currency',
      'Project tag',
    ]);
    assert.equal(
      await page
        .locator('.sy-filter-field.filter-field-month')
        .locator('button[aria-label="Previous month"]')
        .count(),
      1,
    );
    assert.equal(await page.locator('button[aria-label="Next month"]').count(), 1);
    assert.deepEqual(await textList(page.locator('.sy-tx-table thead th')), [
      'Date',
      'Description',
      'Category',
      'Project tag',
      'Amount',
      'Evidence',
    ]);
    assert.deepEqual(await textList(page.locator('#filter-kind option')), [
      'All transaction types',
      'Spending',
      'Income',
      'Internal transfers',
      'Card principal repayments',
      'Interest & fees',
      'Untracked funds',
    ]);
    assert.match(
      normalize(await page.locator('.sy-tx-range').innerText()),
      /^Showing 1-\d+ of \d+ transactions$/,
    );
    const initialTxCount = await page.locator('.sy-tx-table tr.tx-row').count();
    assert.ok(initialTxCount > 0, 'Transactions should show rows for the current filter.');
    assert.equal(await page.locator('.transaksi-done').count(), 1);
    assert.equal(
      normalize(await page.locator('.transaksi-done').innerText()),
      'All transactions shown.',
    );

    await page.selectOption('#filter-kind', 'pengeluaran');
    await page.waitForFunction(() => {
      const rows = [...document.querySelectorAll('.sy-tx-table tr.tx-row')];
      return (
        rows.length > 0 &&
        rows.every((row) =>
          ['Spending', 'Interest & fees'].includes(
            row.querySelector('.entry-tag')?.textContent?.trim() ?? '',
          ),
        )
      );
    });
    const spendingTags = await textList(page.locator('.sy-tx-table tr.tx-row .entry-tag'));
    assert.ok(spendingTags.includes('Spending'));
    await page.selectOption('#filter-kind', 'semua');
    await page.waitForFunction(
      (expectedCount) =>
        document.querySelectorAll('.sy-tx-table tr.tx-row').length === expectedCount,
      initialTxCount,
    );

    const firstCategoryButton = page.locator('.tx-row .category-trigger').first();
    await firstCategoryButton.click();
    const categoryDialog = page.locator('dialog.category-dialog');
    await categoryDialog.waitFor({ state: 'visible' });
    assert.equal(
      normalize(await categoryDialog.locator('#category-dialog-title').innerText()),
      'Change category',
    );
    assert.equal(await activeText(page), 'Cancel');
    await assertNoGradients(page, 'Desktop Category dialog');
    await assertContrast(page, 'Desktop Category dialog');
    await categoryDialog.locator('input[name="category-choice"][value="hiburan"]').check();
    await categoryDialog
      .locator('.sy-btn--primary.dialog-btn', { hasText: 'Save for this transaction' })
      .click();
    await categoryDialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() =>
      document.querySelector('.tx-row .category-trigger')?.textContent?.includes('Entertainment'),
    );
    assert.match(
      normalize(await page.locator('.tx-row .category-trigger').first().innerText()),
      /Entertainment/,
    );
    assert.match(
      normalize(await page.locator('.tx-row .category-source').first().innerText()),
      /Category source: Transaction correction/,
    );
    assert.match(
      normalize(await page.locator('#results-live').innerText()),
      /Category saved for this transaction\./,
    );

    await page.locator('.tx-row .category-trigger').first().click();
    await categoryDialog.waitFor({ state: 'visible' });
    await categoryDialog.locator('button', { hasText: 'Remove transaction correction' }).click();
    await categoryDialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() =>
      document.querySelector('.tx-row .category-source')?.textContent?.includes('Default'),
    );
    assert.match(
      normalize(await page.locator('.tx-row .category-source').first().innerText()),
      /Category source: Default/,
    );

    await page.locator('.tx-row .category-trigger').first().click();
    await categoryDialog.waitFor({ state: 'visible' });
    await categoryDialog.locator('input[name="category-choice"][value="makan-minum"]').check();
    await categoryDialog.locator('button', { hasText: 'Save merchant rule' }).click();
    await categoryDialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() =>
      document.querySelector('.tx-row .category-source')?.textContent?.includes('Merchant rule'),
    );
    assert.match(
      normalize(await page.locator('.tx-row .category-trigger').first().innerText()),
      /Food & dining/,
    );
    assert.match(
      normalize(await page.locator('#results-live').innerText()),
      /Merchant rule saved in this browser\./,
    );

    const emptyProjectTrigger = page.locator('.tx-row .project-trigger-empty').first();
    await emptyProjectTrigger.click();
    const tagDialog = page.locator('dialog.project-tag-dialog');
    await tagDialog.waitFor({ state: 'visible' });
    assert.equal(
      normalize(await tagDialog.locator('#project-tag-dialog-title').innerText()),
      'Project tag',
    );
    assert.equal(await activeText(page), 'Cancel');
    await tagDialog.locator('.sy-btn--primary.dialog-btn', { hasText: 'Save tag' }).click();
    await tagDialog
      .locator('.dialog-error-text', { hasText: 'Enter a project tag name.' })
      .waitFor();
    await tagDialog.locator('#new-project-tag').fill('Proyek Uji');
    await tagDialog.locator('.sy-btn--primary.dialog-btn', { hasText: 'Save tag' }).click();
    await tagDialog.waitFor({ state: 'hidden' });
    await page.locator('.tx-row .project-trigger', { hasText: 'Proyek Uji' }).waitFor();
    assert.ok((await textList(page.locator('#filter-project option'))).includes('Proyek Uji'));

    await page.selectOption('#filter-project', 'Proyek Uji');
    await page.waitForFunction(
      () => document.querySelectorAll('.sy-tx-table tr.tx-row').length === 1,
    );
    assert.equal(
      normalize(await page.locator('.filter-clear').innerText()),
      'Clear project filter',
    );
    await page.locator('.filter-clear').click();
    await page.waitForFunction(() => document.getElementById('filter-project')?.value === 'semua');
    assert.ok((await page.locator('.sy-tx-table tr.tx-row').count()) > 1);

    await page.locator('.tx-row .evidence-toggle').first().click();
    await page.locator('.tx-evidence-row').waitFor({ state: 'visible' });
    assert.match(normalize(await page.locator('.tx-evidence-row').innerText()), /Evidence 1/i);
    assert.match(normalize(await page.locator('.tx-evidence-row').innerText()), /Page \d+/);
    await page.locator('.tx-evidence-row .source-page-btn').first().click();
    await picker.waitFor({ state: 'visible' });
    await picker.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await picker.waitFor({ state: 'hidden' });
    await assertNoGradients(page, 'Desktop Transactions');
    await assertContrast(page, 'Desktop Transactions');
    await page.screenshot({
      path: path.join(workDir, 'rekon-transactions-desktop.png'),
      fullPage: true,
    });

    await page.locator('.sy-rail__item[href="./"]').click();
    await waitForHome(page);
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#home-project option')].some(
        (option) => option.value === 'Proyek Uji',
      ),
    );
    await page.selectOption('#home-project', 'Proyek Uji');
    await page.locator('.sy-home-filters .sy-clear-filter').waitFor();
    await page.locator('.sy-home-filters .sy-clear-filter').click();
    await page.waitForFunction(() => document.getElementById('home-project')?.value === 'semua');
    assert.equal(await page.locator('.sy-home-filters .sy-clear-filter').count(), 0);
    await page
      .locator('a.sy-link[href="transactions"]', { hasText: 'View spending transactions' })
      .first()
      .click();
    await page.waitForSelector('#transaksi-heading');
    await page.waitForSelector('.sy-tx-table tr.tx-row');
    assert.equal(await page.inputValue('#filter-kind'), 'pengeluaran');
    await page.waitForFunction(() => {
      const rows = [...document.querySelectorAll('.sy-tx-table tr.tx-row')];
      return (
        rows.length > 0 &&
        rows.every((row) =>
          ['Spending', 'Interest & fees'].includes(
            row.querySelector('.entry-tag')?.textContent?.trim() ?? '',
          ),
        )
      );
    });
    const linkedTags = await textList(page.locator('.sy-tx-table tr.tx-row .entry-tag'));
    assert.ok(linkedTags.includes('Spending'));
    await page.locator('.sy-rail__item[href="reports"]').click();
    await page.waitForSelector('#laporan-heading');
    await waitForIdle(page);
    await waitForCards(page, 3);

    /* ---------- Cashflow desktop: diagram, list, filters, keyboard, drawer ---------- */
    await page
      .locator('#pdf-input')
      .setInputFiles([
        path.join(workDir, 'home-bca-des-sintetis.pdf'),
        path.join(workDir, 'home-seabank-des-sintetis.pdf'),
      ]);
    await waitForCards(page, 5);
    await waitForIdle(page);
    await page.locator('.sy-rail__item[href="cashflow"]').click();
    await page.waitForSelector('#peta-heading');
    await page.waitForSelector('.flow-card');
    await page.waitForSelector('.flow-link');
    assert.equal(normalize(await page.locator('#peta-heading').innerText()), 'Cashflow');
    assert.match(
      normalize(await page.locator('.sy-page-lead').innerText()),
      /Select a path to see its transactions and source evidence\./,
    );
    assert.equal(
      await page.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      'cashflow',
    );
    assert.deepEqual(await textList(page.locator('.sy-filterbar .sy-filter-label')), [
      'Month',
      'Currency',
      'Project tag',
    ]);
    const metricsText = normalize(await page.locator('.sy-flow-metrics').innerText());
    assert.match(metricsText, /Spending Rp/);
    assert.match(metricsText, /Internal transfers Rp300\.000,00 \(not included in Spending\)/);
    assert.match(metricsText, /accounts with mixed funding/);
    assert.match(
      normalize(await page.locator('.sy-flow-note').innerText()),
      /Internal transfer paths show money moving between your own accounts or wallets\. The amount does not add to combined Spending\./,
    );
    assert.deepEqual(await textList(page.locator('.flow-col-heading')), [
      'EXTERNAL SOURCES',
      'ACCOUNTS & WALLETS',
      'DESTINATIONS',
    ]);
    assert.deepEqual(await textList(page.locator('.flow-legend-item')), [
      'Income',
      'Spending',
      'Internal transfer',
      'Untracked funds',
      'Card principal (not Spending)',
      '?Mixed funding',
    ]);
    assert.match(normalize(await page.locator('.flow-legend-note').innerText()), /Mixed funding:/);
    const flowList = page.locator('details.flow-list');
    assert.equal(await flowList.evaluate((element) => element.open), false);
    assert.match(normalize(await flowList.locator('summary').innerText()), /^Paths \(\d+\)$/);
    await flowList.locator('summary').click();
    await flowList.locator('.flow-list-row').first().waitFor({ state: 'visible' });
    const listRowsText = normalize(await flowList.innerText());
    assert.match(listRowsText, /Rekening Contoh A|BCA/);
    assert.match(listRowsText, /→/);
    assert.match(listRowsText, /Does not add to Spending/);

    const firstLink = page.locator('.flow-link').first();
    await firstLink.focus();
    const firstLinkId = await firstLink.getAttribute('data-flow-link-id');
    await page.keyboard.press('Enter');
    await page.locator('.flow-drawer').waitFor({ state: 'visible' });
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
      'Close path details',
    );
    assert.match(normalize(await page.locator('.flow-drawer').innerText()), /PATH EVIDENCE/);
    await page.keyboard.press('Escape');
    await page.locator('.flow-drawer').waitFor({ state: 'hidden' });
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute('data-flow-link-id')),
      firstLinkId,
    );

    const mixedLink = page.locator('.flow-link--expense[aria-label*="Mixed funding"]').first();
    assert.ok(
      (await mixedLink.count()) > 0,
      'A mixed funding path should exist in the synthetic data.',
    );
    await mixedLink.focus();
    await page.keyboard.press('Enter');
    await page.locator('.flow-drawer').waitFor({ state: 'visible' });
    const mixedDrawerText = normalize(await page.locator('.flow-drawer').innerText());
    for (const snippet of [
      'mixed funding',
      'funding context',
      'transactions on this path',
      'source evidence',
    ]) {
      assert.ok(
        mixedDrawerText.toLowerCase().includes(snippet),
        `Mixed funding drawer should contain ${snippet}. Got: ${mixedDrawerText.slice(0, 600)}`,
      );
    }
    assert.match(mixedDrawerText, /Context:/);
    await assertNoGradients(page, 'Desktop Cashflow drawer');
    await assertContrast(page, 'Desktop Cashflow drawer');
    await page.screenshot({
      path: path.join(workDir, 'rekon-money-flow-desktop.png'),
      fullPage: true,
    });
    await page.locator('.flow-drawer-close').click();
    await page.locator('.flow-drawer').waitFor({ state: 'hidden' });

    const internalLink = page.locator('.flow-link--internal-transfer').first();
    assert.ok((await internalLink.count()) > 0, 'An internal transfer path should exist.');
    await internalLink.focus();
    await page.keyboard.press('Enter');
    await page.locator('.flow-drawer').waitFor({ state: 'visible' });
    const internalText = normalize(await page.locator('.flow-drawer').innerText());
    for (const snippet of [
      'Internal transfer',
      'Does not add to Spending',
      'Outgoing from',
      'Incoming to',
    ]) {
      assert.ok(
        internalText.includes(snippet),
        `Internal transfer drawer should contain ${snippet}.`,
      );
    }
    await page.keyboard.press('Escape');
    await page.locator('.flow-drawer').waitFor({ state: 'hidden' });

    await page.selectOption('#filter-project', 'Proyek Uji');
    await page.locator('.sy-flow-project-note').waitFor({ state: 'visible' });
    assert.match(
      normalize(await page.locator('.sy-flow-metrics').innerText()),
      /Project tag: Proyek Uji/,
    );
    assert.equal(
      normalize(await page.locator('.sy-flow-project-note').innerText()),
      'Spending destinations are filtered to project tag "Proyek Uji". Accounts, internal transfers, and Income stay visible as funding context.',
    );
    await page.locator('.filter-clear').click();
    await page.locator('.sy-flow-project-note').waitFor({ state: 'hidden' });
    await assertNoHorizontalOverflow(page, 'Desktop Cashflow');
    await assertNoGradients(page, 'Desktop Cashflow');
    await assertContrast(page, 'Desktop Cashflow');
    await page.screenshot({
      path: path.join(workDir, 'rekon-money-flow-desktop.png'),
      fullPage: true,
    });
    await page.locator('.sy-rail__item[href="reports"]').click();
    await page.waitForSelector('#laporan-heading');
    await waitForIdle(page);
    await waitForCards(page, 5);

    /* ---------- Delete all data with explicit confirmation ---------- */
    await page.locator('.storage-action').click();
    const deleteAll = page.locator('dialog', { hasText: 'Delete all Rekon data?' });
    await deleteAll.waitFor({ state: 'visible' });
    assert.equal(await activeText(page), 'Cancel');
    const confirmAll = deleteAll.locator('.sy-btn--danger.dialog-btn');
    assert.equal(await confirmAll.isDisabled(), true);
    await assertNoGradients(page, 'Desktop Delete all dialog');
    await assertContrast(page, 'Desktop Delete all dialog');
    await deleteAll.locator('.check').click();
    assert.equal(await confirmAll.isDisabled(), false);
    await confirmAll.click();
    await deleteAll.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.querySelectorAll('.result-card').length === 0);
    await waitForIdle(page);
    const cleared = await readStoreDump(page);
    assert.deepEqual(cleared, { reports: [], rules: [], meta: [] });
    assert.match(normalize(await page.locator('.sy-content').innerText()), /No stored data yet\./);

    /* ---------- Drop + keyboard import paths ---------- */
    const dropBytes = fixtures.get('drop-sintetis.pdf');
    await page.evaluate(
      ({ base64, name }) => {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1)
          bytes[index] = binary.charCodeAt(index);
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], name, { type: 'application/pdf' }));
        const zone = document.querySelector('.dropzone');
        for (const type of ['dragenter', 'dragover', 'drop']) {
          zone.dispatchEvent(
            new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
          );
        }
      },
      { base64: Buffer.from(dropBytes).toString('base64'), name: 'drop-sintetis.pdf' },
    );
    await waitForCards(page, 1);
    await waitForIdle(page);
    assert.equal(await cardByFile(page, 'drop-sintetis.pdf').count(), 1);

    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.dropzone').press('Enter'),
    ]);
    await chooser.setFiles(path.join(workDir, 'keyboard-sintetis.pdf'));
    await waitForCards(page, 2);
    await waitForIdle(page);
    assert.equal(await cardByFile(page, 'keyboard-sintetis.pdf').count(), 1);
    const afterPathsDump = await readStoreDump(page);
    assert.equal(afterPathsDump.reports.length, 2);
    await assertNoPdfBytesInDump(page, afterPathsDump);
    assertCleanRuntime(desktop.tracker, desktop.cspViolations, origin, 'Desktop flow');
    await desktop.context.close();

    /* ---------- Decisions desktop: entry points, modes, three candidates, undo, remembered account ---------- */
    const reviews = await newTrackedPage(browser, { width: 1440, height: 1000 });
    const reviewsPage = reviews.page;
    await reviewsPage.goto(reportsUrl, { waitUntil: 'networkidle' });
    await waitForIdle(reviewsPage);
    await reviewsPage
      .locator('#pdf-input')
      .setInputFiles(
        [
          'review-dup-a.pdf',
          'review-dup-b.pdf',
          'review-gopay.pdf',
          'review-gojek.pdf',
          'review-transfer.pdf',
        ].map((name) => path.join(workDir, name)),
      );
    await waitForCards(reviewsPage, 4);
    await waitForIdle(reviewsPage);
    assert.equal(await reviewsPage.locator('.estimate-card').count(), 1);

    const transactionsNav = reviewsPage.locator('.sy-rail__item[href="transactions"]');
    const pendingCountText = normalize(await transactionsNav.locator('.sy-nav-badge').innerText());
    const pendingCountNumber = Number(pendingCountText);
    assert.ok(pendingCountNumber > 0, 'Transactions badge should show pending candidates.');
    assert.equal(
      await transactionsNav.getAttribute('aria-label'),
      `Transactions, ${pendingCountNumber} pending decisions`,
    );
    assert.equal(
      await transactionsNav.locator('.sy-nav-badge').getAttribute('aria-hidden'),
      'true',
    );
    assert.equal(await reviewsPage.locator('.sy-inbox-btn').count(), 0);
    assert.equal(await reviewsPage.locator('.sy-top .sy-inbox-btn').count(), 0);

    const reportsDecisionsLink = reviewsPage.locator('.sy-next-step a', {
      hasText: `Needs decision (${pendingCountNumber})`,
    });
    assert.equal(await reportsDecisionsLink.getAttribute('href'), 'transactions?mode=decisions');
    assert.match(
      normalize(await reviewsPage.locator('.sy-next-step').innerText()),
      /need decision/,
    );
    await reportsDecisionsLink.click();
    await reviewsPage.waitForSelector('#transaksi-heading');
    await reviewsPage.waitForSelector('.review-card');
    assert.equal(await reviewsPage.evaluate(() => window.location.pathname), '/transactions');
    assert.equal(await reviewsPage.evaluate(() => window.location.search), '?mode=decisions');
    assert.equal(await reviewsPage.locator('#tinjauan-heading').count(), 0);
    assert.equal(
      normalize(await reviewsPage.locator('#transaksi-heading').innerText()),
      'Transactions',
    );
    assert.equal(
      normalize(await reviewsPage.locator('.sy-page-lead').innerText()),
      'Every transaction Rekon counts, with source evidence and pending decisions you can resolve.',
    );
    assert.equal(
      await reviewsPage.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      'transactions',
    );
    assert.equal(await reviewsPage.locator('.sy-inbox-btn').count(), 0);
    assert.equal(
      await reviewsPage
        .locator('.sy-rail__item[aria-label$="pending decisions"]')
        .getAttribute('aria-label'),
      `Transactions, ${pendingCountNumber} pending decisions`,
    );

    // Main tabs: names, selected state, associated panels, disabled filters, and explanation.
    assert.equal(
      await reviewsPage.locator('[role="tablist"][aria-label="Transaction views"]').count(),
      1,
    );
    assert.equal(
      await reviewsPage.locator('#transactions-mode-decision').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      await reviewsPage.locator('#transactions-mode-decision').getAttribute('aria-controls'),
      'transactions-panel-decision',
    );
    assert.equal(
      await reviewsPage.locator('#transactions-panel-decision').getAttribute('role'),
      'tabpanel',
    );
    assert.equal(
      await reviewsPage.locator('#transactions-panel-decision').getAttribute('aria-labelledby'),
      'transactions-mode-decision',
    );
    assert.equal(
      await reviewsPage.locator('[role="tablist"][aria-label="Decision views"]').count(),
      1,
    );
    assert.equal(
      normalize(await reviewsPage.locator('#review-tab-pending').innerText()),
      `Pending (${pendingCountNumber})`,
    );
    assert.equal(
      normalize(await reviewsPage.locator('#review-tab-resolved').innerText()),
      'Decided (0)',
    );
    assert.equal(
      await reviewsPage.locator('#review-tab-pending').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      await reviewsPage.locator('#review-tab-pending').getAttribute('aria-controls'),
      'review-panel-pending',
    );
    assert.equal(
      await reviewsPage.locator('#review-panel-pending').getAttribute('aria-labelledby'),
      'review-tab-pending',
    );
    assert.deepEqual(
      await textList(
        reviewsPage.locator('#transactions-panel-decision .sy-filterbar .sy-filter-label'),
      ),
      ['Month', 'Currency', 'Project tag'],
    );
    for (const selector of [
      '#filter-month',
      '#filter-currency',
      '#filter-project',
      '#transactions-panel-decision button[aria-label="Previous month"]',
      '#transactions-panel-decision button[aria-label="Next month"]',
    ]) {
      assert.equal(await reviewsPage.locator(selector).isDisabled(), true, `${selector} disabled`);
    }
    assert.equal(
      normalize(await reviewsPage.locator('.sy-decision-note').innerText()),
      'Decisions apply to all loaded reports, not only the selected month.',
    );
    assert.deepEqual(await textList(reviewsPage.locator('.review-section-head h2')), [
      'Possible duplicate transactions',
      'GoPay and Gojek matches',
      'Transfers to review',
    ]);
    assert.match(
      normalize(await reviewsPage.locator('.review-card-list').first().innerText()).toLowerCase(),
      /possible duplicate transaction/,
    );
    const reviewsText = normalize(await reviewsPage.locator('.sy-content').innerText());
    for (const snippet of [
      'Is this the same transaction?',
      'Is this payment for this order?',
      'Transfer to your own account?',
      'Merge',
      'Keep separate',
      'Confirm match',
      'Separate',
      'Mark once',
      'Remember destination',
      'Not an internal transfer',
    ]) {
      assert.ok(reviewsText.includes(snippet), `Decision queue should contain: ${snippet}`);
    }
    await assertNoHorizontalOverflow(reviewsPage, 'Desktop decisions');
    await assertNoGradients(reviewsPage, 'Desktop decisions');
    await assertContrast(reviewsPage, 'Desktop decisions');
    await reviewsPage.screenshot({
      path: path.join(workDir, 'rekon-decisions-desktop.png'),
      fullPage: true,
    });

    // Main tab keyboard navigation with wrap, Home, End, and no extra history entries.
    const decisionHistoryLength = await reviewsPage.evaluate(() => window.history.length);
    await reviewsPage.locator('#transactions-mode-decision').focus();
    await reviewsPage.keyboard.press('ArrowLeft');
    await reviewsPage.waitForSelector('#transactions-panel-table');
    assert.equal(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'transactions-mode-table',
    );
    assert.equal(await reviewsPage.evaluate(() => window.location.search), '');
    assert.equal(await reviewsPage.evaluate(() => window.history.length), decisionHistoryLength);
    await reviewsPage.keyboard.press('End');
    await reviewsPage.waitForSelector('#transactions-panel-decision');
    assert.equal(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'transactions-mode-decision',
    );
    assert.equal(await reviewsPage.evaluate(() => window.location.search), '?mode=decisions');
    await reviewsPage.keyboard.press('Home');
    await reviewsPage.waitForSelector('#transactions-panel-table');
    assert.equal(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'transactions-mode-table',
    );
    await reviewsPage.keyboard.press('ArrowRight');
    await reviewsPage.waitForSelector('#transactions-panel-decision');
    assert.equal(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'transactions-mode-decision',
    );
    assert.equal(await reviewsPage.evaluate(() => window.history.length), decisionHistoryLength);

    // Decision sub-tab keyboard navigation.
    await reviewsPage.locator('#review-tab-pending').focus();
    await reviewsPage.keyboard.press('ArrowRight');
    await reviewsPage.waitForSelector('#review-panel-resolved');
    assert.equal(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'review-tab-resolved',
    );
    assert.equal(
      await reviewsPage.locator('#review-tab-resolved').getAttribute('aria-selected'),
      'true',
    );
    await reviewsPage.keyboard.press('Home');
    await reviewsPage.waitForSelector('#review-panel-pending');
    assert.equal(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'review-tab-pending',
    );
    await reviewsPage.keyboard.press('End');
    await reviewsPage.waitForSelector('#review-panel-resolved');
    assert.equal(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'review-tab-resolved',
    );
    await reviewsPage.keyboard.press('ArrowLeft');
    await reviewsPage.waitForSelector('#review-panel-pending');
    assert.equal(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'review-tab-pending',
    );

    const activeReviewState = () =>
      reviewsPage.evaluate(() => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement)) return null;
        return {
          tag: active.tagName,
          id: active.id,
          className: active.className,
          text: (active.textContent ?? '').replace(/\s+/g, ' ').trim(),
          disabled: 'disabled' in active ? Boolean(active.disabled) : false,
        };
      });

    // Merge a duplicate: badge count drops, focus moves to the next action, then undo restores it.
    const duplicateSection = reviewsPage.locator('.review-section', {
      has: reviewsPage.locator('#duplicate-section-title'),
    });
    const duplicateCard = duplicateSection.locator('.review-card').first();
    await assertContrast(reviewsPage, 'Desktop decisions duplicate card');
    await duplicateCard.locator('.sy-btn--primary', { hasText: 'Merge' }).click();
    await reviewsPage.waitForFunction(() =>
      document.querySelector('#results-live')?.textContent?.includes('Transactions merged.'),
    );
    await duplicateSection.waitFor({ state: 'hidden' });
    assert.equal(
      normalize(await transactionsNav.locator('.sy-nav-badge').innerText()),
      String(pendingCountNumber - 1),
    );
    assert.equal(
      await transactionsNav.getAttribute('aria-label'),
      `Transactions, ${pendingCountNumber - 1} pending decisions`,
    );
    const afterMergeFocus = await activeReviewState();
    assert.ok(afterMergeFocus);
    assert.match(afterMergeFocus.className, /review-primary/);
    assert.equal(afterMergeFocus.disabled, false);
    await reviewsPage.locator('#review-tab-resolved').click();
    const duplicateResolved = reviewsPage.locator('.resolved-item', { hasText: 'Duplicate' });
    await duplicateResolved.waitFor({ state: 'visible' });
    assert.match(
      normalize(await duplicateResolved.innerText()),
      /Transactions merged\. All source evidence is available\./,
    );
    await duplicateResolved.locator('button', { hasText: 'Undo' }).click();
    await duplicateResolved.waitFor({ state: 'hidden' });
    const afterUndoFocus = await activeReviewState();
    assert.ok(afterUndoFocus);
    assert.notEqual(afterUndoFocus.tag, 'BODY');
    await reviewsPage.locator('#review-tab-pending').click();
    await duplicateSection.waitFor({ state: 'visible' });
    assert.equal(
      normalize(await transactionsNav.locator('.sy-nav-badge').innerText()),
      String(pendingCountNumber),
    );

    // Confirm a match, undo, then separate it.
    const matchSection = reviewsPage.locator('.review-section', {
      has: reviewsPage.locator('#match-section-title'),
    });
    const matchCard = matchSection.locator('.review-card').first();
    assert.match(normalize(await matchCard.innerText()), /Confirm match/);
    await matchCard.locator('.sy-btn--primary', { hasText: 'Confirm match' }).click();
    await reviewsPage.waitForFunction(() =>
      document.querySelector('#results-live')?.textContent?.includes('Payment and order matched.'),
    );
    await matchSection.waitFor({ state: 'hidden' });
    assert.equal(
      normalize(await transactionsNav.locator('.sy-nav-badge').innerText()),
      String(pendingCountNumber - 1),
    );
    const afterMatchFocus = await activeReviewState();
    assert.ok(afterMatchFocus);
    assert.match(afterMatchFocus.className, /review-primary/);
    await reviewsPage.locator('#review-tab-resolved').click();
    const matchResolved = reviewsPage.locator('.resolved-item', { hasText: 'GoPay-Gojek' });
    await matchResolved.waitFor({ state: 'visible' });
    assert.match(
      normalize(await matchResolved.innerText()),
      /Payment and order matched\. Spending is counted once\./,
    );
    await matchResolved.locator('button', { hasText: 'Undo' }).click();
    await matchResolved.waitFor({ state: 'hidden' });
    await reviewsPage.locator('#review-tab-pending').click();
    await matchSection.waitFor({ state: 'visible' });
    await matchSection
      .locator('.review-card')
      .first()
      .locator('button', { hasText: 'Separate' })
      .click();
    await reviewsPage.waitForFunction(() =>
      document
        .querySelector('#results-live')
        ?.textContent?.includes('Payment and order separated.'),
    );
    await matchSection.waitFor({ state: 'hidden' });
    assert.equal(
      normalize(await transactionsNav.locator('.sy-nav-badge').innerText()),
      String(pendingCountNumber - 1),
    );
    await reviewsPage.locator('#review-tab-resolved').click();
    const separatedResolved = reviewsPage.locator('.resolved-item', { hasText: 'GoPay-Gojek' });
    await separatedResolved.waitFor({ state: 'visible' });
    assert.match(normalize(await separatedResolved.innerText()), /Payment and order separated\./);
    await reviewsPage.locator('#review-tab-pending').click();

    // Remember a transfer destination, then forget it in Reports.
    const transferSection = reviewsPage.locator('.review-section', {
      has: reviewsPage.locator('#transfer-section-title'),
    });
    const transferCard = transferSection.locator('.review-card').first();
    const transferText = normalize(await transferCard.innerText());
    assert.match(transferText, /destination: .*\(not imported\)/);
    assert.match(transferText, /Remember destination/);
    await transferCard.locator('button', { hasText: 'Remember destination' }).click();
    const rememberDialog = reviewsPage.locator('dialog.dialog-remember');
    await rememberDialog.waitFor({ state: 'visible' });
    assert.equal(
      normalize(await rememberDialog.locator('#remember-account-title').innerText()),
      'Remember this destination account?',
    );
    assert.equal(await activeText(reviewsPage), 'Cancel');
    const rememberText = normalize(await rememberDialog.innerText());
    assert.match(rememberText, /Source ID REK-CONTOH-77/);
    assert.match(
      rememberText,
      /This transfer and other transfers to the same account will be treated as internal transfers\. This rule is saved in this browser and can be forgotten in Reports\./,
    );
    await assertNoGradients(reviewsPage, 'Desktop Remember account dialog');
    await assertContrast(reviewsPage, 'Desktop Remember account dialog');
    await rememberDialog.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await rememberDialog.waitFor({ state: 'hidden' });
    assert.match(
      await reviewsPage.evaluate(() => document.activeElement?.textContent ?? ''),
      /Remember destination/,
    );
    await transferCard.locator('button', { hasText: 'Remember destination' }).click();
    await rememberDialog.waitFor({ state: 'visible' });
    await rememberDialog.locator('.dialog-actions button', { hasText: 'Remember account' }).click();
    await rememberDialog.waitFor({ state: 'hidden' });
    await reviewsPage.waitForFunction(() =>
      document
        .querySelector('#results-live')
        ?.textContent?.includes('Destination account remembered.'),
    );
    await transferSection.waitFor({ state: 'hidden' });
    assert.equal(
      normalize(await transactionsNav.locator('.sy-nav-badge').innerText()),
      String(pendingCountNumber - 2),
    );

    await reviewsPage.locator('.sy-rail__item[href="reports"]').click();
    await reviewsPage.waitForSelector('#laporan-heading');
    await waitForIdle(reviewsPage);
    await reviewsPage
      .locator('.stored-rules-panel', { hasText: 'Remembered destination accounts (1)' })
      .waitFor();
    const rememberedRow = reviewsPage
      .locator('.stored-rule-row', { hasText: 'REK-CONTOH-77' })
      .first();
    await rememberedRow.waitFor({ state: 'visible' });
    await rememberedRow.locator('button', { hasText: 'Forget' }).click();
    const forgetDialog = reviewsPage.locator('dialog.dialog-forget');
    await forgetDialog.waitFor({ state: 'visible' });
    assert.equal(await activeText(reviewsPage), 'Cancel');
    assert.match(normalize(await forgetDialog.innerText()), /Forget this destination account\?/);
    await forgetDialog.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await forgetDialog.waitFor({ state: 'hidden' });
    assert.equal(await rememberedRow.count(), 1);
    await rememberedRow.locator('button', { hasText: 'Forget' }).click();
    await forgetDialog.waitFor({ state: 'visible' });
    await forgetDialog.locator('.dialog-actions button', { hasText: 'Forget account' }).click();
    await forgetDialog.waitFor({ state: 'hidden' });
    await reviewsPage
      .locator('.stored-rules-panel', { hasText: 'No remembered destination accounts yet.' })
      .waitFor();
    assert.equal(
      normalize(await transactionsNav.locator('.sy-nav-badge').innerText()),
      String(pendingCountNumber - 1),
    );

    // Navigation link opens the ledger by default; the shortcut opens decisions and focuses its tab.
    await reviewsPage.locator('.sy-rail__item[href="transactions"]').click();
    await reviewsPage.waitForSelector('#transaksi-heading');
    await reviewsPage.waitForSelector('#transactions-panel-table');
    assert.equal(await reviewsPage.evaluate(() => window.location.pathname), '/transactions');
    assert.equal(await reviewsPage.evaluate(() => window.location.search), '');
    assert.equal(
      await reviewsPage.locator('#transactions-mode-table').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      await reviewsPage.locator('#filter-kind option[value="perlu-ditinjau"]').count(),
      0,
    );
    await reviewsPage.selectOption('#filter-kind', 'pengeluaran');
    const ledgerKindBefore = await reviewsPage.inputValue('#filter-kind');
    const ledgerFiltersBefore = await reviewsPage.evaluate(() => ({
      month: document.getElementById('filter-month')?.value ?? '',
      currency: document.getElementById('filter-currency')?.value ?? '',
      project: document.getElementById('filter-project')?.value ?? '',
    }));
    const shortcut = reviewsPage.locator('.sy-decision-shortcut');
    assert.equal(
      normalize(await shortcut.innerText()),
      `Needs decision (${pendingCountNumber - 1})`,
    );
    await shortcut.click();
    await reviewsPage.waitForSelector('#transactions-panel-decision');
    assert.equal(await reviewsPage.evaluate(() => window.location.search), '?mode=decisions');
    assert.equal(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'transactions-mode-decision',
    );
    assert.deepEqual(
      await reviewsPage.evaluate(() => ({
        month: document.getElementById('filter-month')?.value ?? '',
        currency: document.getElementById('filter-currency')?.value ?? '',
        project: document.getElementById('filter-project')?.value ?? '',
      })),
      ledgerFiltersBefore,
    );
    await reviewsPage.locator('#transactions-mode-table').click();
    await reviewsPage.waitForSelector('#transactions-panel-table');
    assert.equal(await reviewsPage.inputValue('#filter-kind'), ledgerKindBefore);
    await reviewsPage.selectOption('#filter-kind', 'semua');
    await reviewsPage.locator('#transactions-mode-decision').click();
    await reviewsPage.waitForSelector('#transactions-panel-decision');
    await reviewsPage.waitForSelector('.review-card');

    // Mark once, edit the marking, and undo it.
    const transferCardAgain = reviewsPage
      .locator('.review-section', { has: reviewsPage.locator('#transfer-section-title') })
      .locator('.review-card')
      .first();
    await transferCardAgain.locator('button', { hasText: 'Mark once' }).click();
    await reviewsPage.waitForFunction(() =>
      document
        .querySelector('#results-live')
        ?.textContent?.includes('Transfer marked as an Internal transfer.'),
    );
    await reviewsPage.locator('#review-tab-resolved').click();
    const onceResolved = reviewsPage.locator('.resolved-item', {
      hasText: 'Internal transfer once',
    });
    await onceResolved.waitFor({ state: 'visible' });
    await onceResolved.locator('button', { hasText: 'Change marking' }).click();
    await reviewsPage.locator('#editing-transfer-title').waitFor({ state: 'visible' });
    const editingCard = reviewsPage
      .locator('.review-section', { has: reviewsPage.locator('#editing-transfer-title') })
      .locator('.review-card');
    await editingCard.locator('button', { hasText: 'Not an internal transfer' }).click();
    await reviewsPage.waitForFunction(() =>
      document
        .querySelector('#results-live')
        ?.textContent?.includes('Transfer marked as not internal.'),
    );
    await reviewsPage.locator('#editing-transfer-title').waitFor({ state: 'hidden' });
    const notInternalResolved = reviewsPage
      .locator('.resolved-item', { hasText: 'Not an internal transfer' })
      .first();
    await notInternalResolved.waitFor({ state: 'visible' });
    await notInternalResolved.locator('button', { hasText: 'Undo' }).click();
    await notInternalResolved.waitFor({ state: 'hidden' });
    await reviewsPage.locator('#review-tab-pending').click();
    await reviewsPage
      .locator('.review-section', { has: reviewsPage.locator('#transfer-section-title') })
      .waitFor({ state: 'visible' });

    // Reload keeps decision mode; Pending is selected by default and saved history remains.
    await reviewsPage.reload({ waitUntil: 'networkidle' });
    await reviewsPage.waitForSelector('#transaksi-heading');
    await reviewsPage.waitForSelector('#review-tab-resolved');
    assert.equal(await reviewsPage.evaluate(() => window.location.search), '?mode=decisions');
    assert.equal(
      await reviewsPage.locator('#transactions-mode-decision').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      await reviewsPage.locator('#review-tab-pending').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      normalize(await reviewsPage.locator('#review-tab-pending').innerText()),
      `Pending (${pendingCountNumber - 1})`,
    );
    assert.equal(
      normalize(await reviewsPage.locator('#review-tab-resolved').innerText()),
      'Decided (1)',
    );
    await reviewsPage.locator('#review-tab-resolved').click();
    await reviewsPage
      .locator('.resolved-item', { hasText: 'Payment and order separated.' })
      .waitFor({ state: 'visible' });
    await assertNoHorizontalOverflow(reviewsPage, 'Desktop decisions reload');
    await assertNoGradients(reviewsPage, 'Desktop decisions reload');
    await assertContrast(reviewsPage, 'Desktop decisions reload');

    // Cashflow drawer: closes, opens decisions, focuses Transfers to review, and clears focus param.
    await reviewsPage.locator('.sy-rail__item[href="cashflow"]').click();
    await reviewsPage.waitForSelector('#peta-heading');
    await reviewsPage.waitForSelector('.flow-link--needs-review');
    const reviewFlowLink = reviewsPage.locator('.flow-link--needs-review').first();
    await reviewFlowLink.focus();
    await reviewsPage.keyboard.press('Enter');
    await reviewsPage.locator('.flow-drawer').waitFor({ state: 'visible' });
    const openReviewButton = reviewsPage.locator('.flow-drawer-actions button', {
      hasText: 'Open transfer in Transactions',
    });
    assert.equal(await openReviewButton.count(), 1);
    await openReviewButton.click();
    await reviewsPage.waitForSelector('#transaksi-heading');
    await reviewsPage.waitForSelector('#transfer-section-title');
    await reviewsPage.waitForFunction(
      () => document.activeElement?.id === 'transfer-section-title',
    );
    assert.equal(await reviewsPage.evaluate(() => window.location.pathname), '/transactions');
    assert.equal(await reviewsPage.evaluate(() => window.location.search), '?mode=decisions');
    assert.equal(await reviewsPage.locator('.flow-drawer').count(), 0);
    assert.equal(
      await reviewsPage.locator('#transactions-mode-decision').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      await reviewsPage.locator('#review-tab-pending').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      normalize(await reviewsPage.locator('#transfer-section-title').innerText()),
      'Transfers to review',
    );
    await reviewsPage.reload({ waitUntil: 'networkidle' });
    await reviewsPage.waitForSelector('#transaksi-heading');
    await reviewsPage.waitForSelector('#review-tab-pending');
    assert.equal(await reviewsPage.evaluate(() => window.location.search), '?mode=decisions');
    assert.equal(
      await reviewsPage.locator('#transactions-mode-decision').getAttribute('aria-selected'),
      'true',
    );
    assert.notEqual(
      await reviewsPage.evaluate(() => document.activeElement?.id),
      'transfer-section-title',
    );
    await assertNoHorizontalOverflow(reviewsPage, 'Desktop decisions after transfer focus');
    await assertContrast(reviewsPage, 'Desktop decisions after transfer focus');
    assertCleanRuntime(reviews.tracker, reviews.cspViolations, origin, 'Desktop decisions flow');
    await reviews.context.close();

    /* ---------- Mobile 360px: empty, import, sheets, touch targets ---------- */
    const mobile = await newTrackedPage(browser, { width: 360, height: 800 });
    const mobilePage = mobile.page;
    await mobilePage.goto(reportsUrl, { waitUntil: 'networkidle' });
    await waitForIdle(mobilePage);
    assert.equal(await mobilePage.locator('.sy-rail').isVisible(), false);
    assert.equal(await mobilePage.locator('.sy-bottomnav').isVisible(), true);
    assert.equal(await mobilePage.locator('.sy-bottomnav__item').count(), 4);
    assert.deepEqual(await textList(mobilePage.locator('.sy-bottomnav__item span')), [
      'Home',
      'Cashflow',
      'Transactions',
      'Reports',
    ]);
    assert.equal(
      normalize(await mobilePage.locator('.sy-top__mobile-title').innerText()),
      'Reports',
    );
    assert.equal(await mobilePage.locator('.sy-top .sy-inbox-btn').count(), 0);
    assert.equal(await mobilePage.locator('.sy-nav-badge').count(), 0);
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Reports empty');
    await assertNoGradients(mobilePage, 'Mobile Reports empty');
    await assertContrast(mobilePage, 'Mobile Reports empty');
    await assertTouchTargets(mobilePage, 'Mobile Reports empty', [
      '.sy-dropzone__cta',
      '.sy-bottomnav__item',
    ]);
    await mobilePage.screenshot({
      path: path.join(workDir, 'rekon-reports-empty-mobile.png'),
      fullPage: true,
    });

    await mobilePage
      .locator('#pdf-input')
      .setInputFiles(path.join(workDir, 'laporan-bca-sintetis.pdf'));
    await waitForCards(mobilePage, 1);
    await waitForIdle(mobilePage);
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Reports with data');
    await assertNoGradients(mobilePage, 'Mobile Reports with data');
    await assertContrast(mobilePage, 'Mobile Reports with data');
    await assertTouchTargets(mobilePage, 'Mobile Reports with data', [
      '.sy-next-step .sy-btn',
      '.card-delete',
      '.source-page-btn',
      '.sy-bottomnav__item',
      '.storage-details summary',
    ]);
    await mobilePage.screenshot({
      path: path.join(workDir, 'rekon-reports-mobile.png'),
      fullPage: true,
    });

    const mobileDeleteTrigger = cardByFile(mobilePage, 'laporan-bca-sintetis.pdf').locator(
      '.card-delete',
    );
    await mobileDeleteTrigger.click();
    const mobileDelete = mobilePage
      .locator('dialog.dialog-danger', { hasText: 'Delete this report?' })
      .first();
    await mobileDelete.waitFor({ state: 'visible' });
    assert.equal(await activeText(mobilePage), 'Cancel');
    const mobileDeleteBox = await mobileDelete.boundingBox();
    assert.ok(mobileDeleteBox, 'Mobile delete sheet should be visible.');
    assert.ok(
      mobileDeleteBox.width >= 359 && mobileDeleteBox.height >= 799,
      `Delete dialog must be full-screen on mobile (got ${mobileDeleteBox.width}x${mobileDeleteBox.height}).`,
    );
    const mobileDeleteRadius = await mobileDelete.evaluate(
      (element) => getComputedStyle(element).borderRadius,
    );
    assert.equal(mobileDeleteRadius, '0px');
    await assertTouchTargets(mobilePage, 'Mobile Delete report sheet', [
      '.dialog-actions .dialog-btn',
    ]);
    await assertContrast(mobilePage, 'Mobile Delete report sheet');
    await mobileDelete.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await mobileDelete.waitFor({ state: 'hidden' });

    const mobileSource = cardByFile(mobilePage, 'laporan-bca-sintetis.pdf')
      .locator('.source-page-btn')
      .first();
    await mobileSource.click();
    const mobilePicker = mobilePage.locator('dialog.dialog-picker');
    await mobilePicker.waitFor({ state: 'visible' });
    const pickerBox = await mobilePicker.boundingBox();
    assert.ok(
      pickerBox && pickerBox.width >= 359 && pickerBox.height >= 799,
      'Picker must be full-screen on mobile.',
    );
    await assertTouchTargets(mobilePage, 'Mobile PDF picker sheet', [
      '.dialog-actions .dialog-btn',
    ]);
    await assertContrast(mobilePage, 'Mobile PDF picker sheet');
    await mobilePicker.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await mobilePicker.waitFor({ state: 'hidden' });

    /* ---------- Mobile Transactions: cards, editing sheets, touch targets ---------- */
    await mobilePage.locator('#pdf-input').setInputFiles(path.join(workDir, 'gopay-sintetis.pdf'));
    await waitForCards(mobilePage, 2);
    await waitForIdle(mobilePage);
    await mobilePage.locator('.sy-bottomnav__item[href="transactions"]').click();
    await mobilePage.waitForSelector('#transaksi-heading');
    await mobilePage.waitForSelector('.sy-tx-table tr.tx-row');
    assert.equal(
      normalize(await mobilePage.locator('#transaksi-heading').innerText()),
      'Transactions',
    );
    assert.equal(
      await mobilePage
        .locator('.sy-tx-table thead')
        .evaluate((element) => getComputedStyle(element).display),
      'none',
    );
    assert.equal(
      await mobilePage
        .locator('.sy-tx-table tr.tx-row')
        .first()
        .evaluate((element) => getComputedStyle(element).display),
      'grid',
    );
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Transactions');
    await assertNoGradients(mobilePage, 'Mobile Transactions');
    await assertContrast(mobilePage, 'Mobile Transactions');
    await assertTouchTargets(mobilePage, 'Mobile Transactions', [
      '.sy-tx-table tr.tx-row .sy-chip-btn',
      '.sy-tx-table tr.tx-row .category-trigger',
      '.sy-tx-table tr.tx-row .project-trigger',
      '.sy-tx-table tr.tx-row .evidence-toggle',
      '.sy-bottomnav__item',
    ]);
    await mobilePage.locator('.tx-row .evidence-toggle').first().click();
    await mobilePage.locator('.tx-evidence-row').waitFor({ state: 'visible' });
    await assertTouchTargets(mobilePage, 'Mobile Transaction evidence', [
      '.tx-evidence-row .source-page-btn',
    ]);
    await mobilePage.locator('.tx-row .evidence-toggle').first().click();
    await mobilePage.screenshot({
      path: path.join(workDir, 'rekon-transactions-mobile.png'),
      fullPage: true,
    });

    await mobilePage.locator('.tx-row .category-trigger').first().click();
    const mobileCategory = mobilePage.locator('dialog.category-dialog');
    await mobileCategory.waitFor({ state: 'visible' });
    assert.equal(await activeText(mobilePage), 'Cancel');
    const mobileCategoryBox = await mobileCategory.boundingBox();
    assert.ok(
      mobileCategoryBox && mobileCategoryBox.width >= 359 && mobileCategoryBox.height >= 799,
      'Category dialog must be full-screen on mobile.',
    );
    await assertTouchTargets(mobilePage, 'Mobile Category sheet', [
      '.category-dialog-actions .dialog-actions-right > button',
    ]);
    await assertNoGradients(mobilePage, 'Mobile Category sheet');
    await assertContrast(mobilePage, 'Mobile Category sheet');
    await mobileCategory.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await mobileCategory.waitFor({ state: 'hidden' });

    await mobilePage.locator('.tx-row .project-trigger').first().click();
    const mobileTag = mobilePage.locator('dialog.project-tag-dialog');
    await mobileTag.waitFor({ state: 'visible' });
    const mobileTagBox = await mobileTag.boundingBox();
    assert.ok(
      mobileTagBox && mobileTagBox.width >= 359 && mobileTagBox.height >= 799,
      'Project tag dialog must be full-screen on mobile.',
    );
    await assertTouchTargets(mobilePage, 'Mobile Project tag sheet', [
      '.dialog-actions .dialog-btn',
    ]);
    await assertContrast(mobilePage, 'Mobile Project tag sheet');
    await mobileTag.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await mobileTag.waitFor({ state: 'hidden' });

    /* ---------- Mobile Cashflow: list first, scrollable diagram, full-screen drawer ---------- */
    await mobilePage.locator('.sy-bottomnav__item[href="cashflow"]').click();
    await mobilePage.waitForSelector('#peta-heading');
    await mobilePage.waitForSelector('.flow-list-row');
    assert.equal(normalize(await mobilePage.locator('#peta-heading').innerText()), 'Cashflow');
    assert.equal(await mobilePage.locator('.sy-rail').isVisible(), false);
    const mobileFlowList = mobilePage.locator('details.flow-list');
    assert.equal(await mobileFlowList.evaluate((element) => element.open), true);
    const diagramScroll = await mobilePage.locator('.sy-flow-map-scroll').evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      overflowX: getComputedStyle(element).overflowX,
    }));
    assert.ok(
      diagramScroll.scrollWidth > diagramScroll.clientWidth && diagramScroll.overflowX === 'auto',
      'The diagram should scroll inside its container without widening the page.',
    );
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Cashflow');
    await assertNoGradients(mobilePage, 'Mobile Cashflow');
    await assertContrast(mobilePage, 'Mobile Cashflow');
    await assertTouchTargets(mobilePage, 'Mobile Cashflow', [
      '.flow-list > summary',
      '.flow-list-row',
      '.sy-bottomnav__item',
    ]);
    await mobilePage.locator('.flow-list-row').first().click();
    await mobilePage.locator('.flow-drawer').waitFor({ state: 'visible' });
    const mobileDrawerBox = await mobilePage.locator('.flow-drawer').boundingBox();
    assert.ok(
      mobileDrawerBox && mobileDrawerBox.width >= 359 && mobileDrawerBox.height >= 799,
      'Cashflow drawer must be full-screen on mobile.',
    );
    assert.equal(
      await mobilePage.evaluate(() => document.activeElement?.getAttribute('aria-label')),
      'Close path details',
    );
    await assertTouchTargets(mobilePage, 'Mobile Cashflow drawer', [
      '.flow-drawer-close',
      '.flow-drawer-actions .sy-btn',
    ]);
    await assertNoGradients(mobilePage, 'Mobile Cashflow drawer');
    await assertContrast(mobilePage, 'Mobile Cashflow drawer');
    await mobilePage.screenshot({
      path: path.join(workDir, 'rekon-money-flow-mobile.png'),
      fullPage: true,
    });
    await mobilePage.keyboard.press('Escape');
    await mobilePage.locator('.flow-drawer').waitFor({ state: 'hidden' });
    const mobileFocus = await mobilePage.evaluate(() => ({
      flowLink: document.activeElement?.getAttribute('data-flow-link-id'),
      heading: document.activeElement?.id,
    }));
    assert.ok(
      mobileFocus.flowLink !== null || mobileFocus.heading === 'peta-heading',
      'Closing the drawer should restore focus to a path or the page heading.',
    );

    await mobilePage.locator('.sy-bottomnav__item[href="./"]').click();
    await waitForHome(mobilePage);
    assert.equal(await mobilePage.locator('.sy-rail').isVisible(), false);
    assert.equal(await mobilePage.locator('.sy-home-filters').count(), 1);
    assert.equal(await mobilePage.locator('.sy-home-filters .sy-filter-field').count(), 2);
    assert.equal(await mobilePage.locator('.sy-filter-note').count(), 0);
    const mobileProvisional = mobilePage.locator('.sy-provisional__summary');
    assert.equal(await mobileProvisional.count(), 1);
    const mobileProvisionalBox = await mobileProvisional.evaluate((node) => {
      const summaryBox = node.getBoundingClientRect();
      const filtersBox = node.closest('.sy-home-filters')?.getBoundingClientRect();
      return {
        height: summaryBox.height,
        width: summaryBox.width,
        filtersWidth: filtersBox?.width ?? 0,
      };
    });
    assert.ok(
      mobileProvisionalBox.height >= 43.5 && mobileProvisionalBox.height <= 44.5,
      `Mobile provisional chip should be 44px tall, got ${mobileProvisionalBox.height.toFixed(1)}px.`,
    );
    assert.ok(
      Math.abs(mobileProvisionalBox.width - mobileProvisionalBox.filtersWidth) < 1,
      'Mobile provisional chip should span the filter row.',
    );
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Home');
    await assertNoGradients(mobilePage, 'Mobile Home');
    await assertContrast(mobilePage, 'Mobile Home');
    await assertTouchTargets(mobilePage, 'Mobile Home', [
      '.sy-bottomnav__item',
      '.sy-home-filters .sy-select',
      '.sy-provisional__summary',
    ]);

    await mobileProvisional.click();
    await mobilePage.locator('.sy-provisional__panel').waitFor({ state: 'visible' });
    assert.equal(
      await mobilePage.locator('.sy-provisional__details').evaluate((node) => node.open),
      true,
    );
    const mobileProvisionalPanelStyle = await mobilePage
      .locator('.sy-provisional__panel')
      .evaluate((node) => {
        const style = getComputedStyle(node);
        return { position: style.position, boxShadow: style.boxShadow };
      });
    assert.equal(mobileProvisionalPanelStyle.position, 'static');
    assert.equal(mobileProvisionalPanelStyle.boxShadow, 'none');
    await mobilePage.screenshot({
      path: path.join(workDir, 'rekon-home-mobile-provisional-open.png'),
      fullPage: true,
    });
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Home provisional panel');
    await assertNoGradients(mobilePage, 'Mobile Home provisional panel');
    await assertContrast(mobilePage, 'Mobile Home provisional panel');
    await mobilePage.keyboard.press('Escape');
    await mobilePage.locator('.sy-provisional__panel').waitFor({ state: 'hidden' });

    await mobilePage.screenshot({
      path: path.join(workDir, 'rekon-home-mobile.png'),
      fullPage: true,
    });
    assertCleanRuntime(mobile.tracker, mobile.cspViolations, origin, 'Mobile flow');
    await mobile.context.close();

    /* ---------- Mobile decisions: entry point, stacked cards, touch targets, resolution, reload ---------- */
    const mobileReviews = await newTrackedPage(browser, { width: 360, height: 800 });
    const mobileReviewsPage = mobileReviews.page;
    await mobileReviewsPage.goto(reportsUrl, { waitUntil: 'networkidle' });
    await waitForIdle(mobileReviewsPage);
    await mobileReviewsPage
      .locator('#pdf-input')
      .setInputFiles(
        [
          'review-dup-a.pdf',
          'review-dup-b.pdf',
          'review-gopay.pdf',
          'review-gojek.pdf',
          'review-transfer.pdf',
        ].map((name) => path.join(workDir, name)),
      );
    await waitForCards(mobileReviewsPage, 4);
    await waitForIdle(mobileReviewsPage);
    assert.equal(await mobileReviewsPage.locator('.estimate-card').count(), 1);
    assert.equal(await mobileReviewsPage.locator('.sy-inbox-btn').count(), 0);
    const mobileTransactionsNav = mobileReviewsPage.locator(
      '.sy-bottomnav__item[href="transactions"]',
    );
    const mobilePendingInitial = Number(
      normalize(await mobileTransactionsNav.locator('.sy-nav-badge').innerText()),
    );
    assert.equal(mobilePendingInitial, 3);
    assert.equal(
      await mobileTransactionsNav.getAttribute('aria-label'),
      `Transactions, ${mobilePendingInitial} pending decisions`,
    );
    assert.equal(
      await mobileTransactionsNav.locator('.sy-nav-badge').getAttribute('aria-hidden'),
      'true',
    );
    await mobileReviewsPage
      .locator('.sy-next-step a', { hasText: `Needs decision (${mobilePendingInitial})` })
      .click();
    await mobileReviewsPage.waitForSelector('#transaksi-heading');
    await mobileReviewsPage.waitForSelector('.review-card');
    assert.equal(await mobileReviewsPage.evaluate(() => window.location.pathname), '/transactions');
    assert.equal(await mobileReviewsPage.evaluate(() => window.location.search), '?mode=decisions');
    assert.equal(await mobileTransactionsNav.getAttribute('aria-current'), 'page');
    assert.equal(await mobileReviewsPage.locator('.sy-top__mobile-title').isVisible(), true);
    assert.equal(
      normalize(await mobileReviewsPage.locator('.sy-top__mobile-title').innerText()),
      'Transactions',
    );
    assert.equal(
      await mobileReviewsPage
        .locator('.evidence-compare')
        .first()
        .evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length),
      1,
      'Evidence comparison should be one column on mobile.',
    );
    const mobilePageButton = await mobileReviewsPage
      .locator('.compare-panel .source-page-btn')
      .first()
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return { background: style.backgroundColor, color: style.color };
      });
    assert.equal(
      mobilePageButton.background,
      'rgb(22, 28, 36)',
      `Evidence page button should use the dark panel color. Got ${JSON.stringify(mobilePageButton)}`,
    );
    await assertNoHorizontalOverflow(mobileReviewsPage, 'Mobile decisions');
    await assertNoGradients(mobileReviewsPage, 'Mobile decisions');
    await assertContrast(mobileReviewsPage, 'Mobile decisions');
    await assertTouchTargets(mobileReviewsPage, 'Mobile decisions', [
      '.sy-tab',
      '.review-card .sy-btn',
      '.sy-bottomnav__item',
      '.sy-filterbar .sy-select',
      '.month-step',
    ]);
    await mobileReviewsPage.screenshot({
      path: path.join(workDir, 'rekon-decisions-mobile.png'),
      fullPage: true,
    });

    const mobileTransferCard = mobileReviewsPage
      .locator('.review-section', { has: mobileReviewsPage.locator('#transfer-section-title') })
      .locator('.review-card')
      .first();
    await mobileTransferCard.locator('button', { hasText: 'Remember destination' }).click();
    const mobileRemember = mobileReviewsPage.locator('dialog.dialog-remember');
    await mobileRemember.waitFor({ state: 'visible' });
    assert.equal(await activeText(mobileReviewsPage), 'Cancel');
    const mobileRememberBox = await mobileRemember.boundingBox();
    assert.ok(
      mobileRememberBox && mobileRememberBox.width >= 359 && mobileRememberBox.height >= 799,
      'Remember account dialog must be full-screen on mobile.',
    );
    await assertTouchTargets(mobileReviewsPage, 'Mobile Remember account sheet', [
      '.dialog-actions .dialog-btn',
    ]);
    await assertNoGradients(mobileReviewsPage, 'Mobile Remember account sheet');
    await assertContrast(mobileReviewsPage, 'Mobile Remember account sheet');
    await mobileRemember.locator('.dialog-actions button', { hasText: 'Cancel' }).click();
    await mobileRemember.waitFor({ state: 'hidden' });

    // Resolve one candidate of each type on mobile and verify counts and badge visibility.
    const mobileDuplicateSection = mobileReviewsPage.locator('.review-section', {
      has: mobileReviewsPage.locator('#duplicate-section-title'),
    });
    await mobileDuplicateSection
      .locator('.review-card')
      .first()
      .locator('.sy-btn--primary', { hasText: 'Merge' })
      .click();
    await mobileReviewsPage.waitForFunction(() =>
      document.querySelector('#results-live')?.textContent?.includes('Transactions merged.'),
    );
    await mobileDuplicateSection.waitFor({ state: 'hidden' });
    assert.equal(normalize(await mobileTransactionsNav.locator('.sy-nav-badge').innerText()), '2');
    const mobileMatchSection = mobileReviewsPage.locator('.review-section', {
      has: mobileReviewsPage.locator('#match-section-title'),
    });
    await mobileMatchSection
      .locator('.review-card')
      .first()
      .locator('.sy-btn--primary', { hasText: 'Confirm match' })
      .click();
    await mobileReviewsPage.waitForFunction(() =>
      document.querySelector('#results-live')?.textContent?.includes('Payment and order matched.'),
    );
    await mobileMatchSection.waitFor({ state: 'hidden' });
    assert.equal(normalize(await mobileTransactionsNav.locator('.sy-nav-badge').innerText()), '1');
    const mobileTransferSection = mobileReviewsPage.locator('.review-section', {
      has: mobileReviewsPage.locator('#transfer-section-title'),
    });
    await mobileTransferSection
      .locator('.review-card')
      .first()
      .locator('button', { hasText: 'Mark once' })
      .click();
    await mobileReviewsPage.waitForFunction(() =>
      document
        .querySelector('#results-live')
        ?.textContent?.includes('Transfer marked as an Internal transfer.'),
    );
    await mobileTransferSection.waitFor({ state: 'hidden' });
    assert.equal(await mobileTransactionsNav.locator('.sy-nav-badge').count(), 0);
    assert.equal(await mobileTransactionsNav.getAttribute('aria-label'), null);
    assert.equal(
      normalize(await mobileReviewsPage.locator('#review-tab-pending').innerText()),
      'Pending (0)',
    );
    await mobileReviewsPage
      .locator('[data-empty-state="nothing-to-review"]', { hasText: 'Nothing needs decision' })
      .waitFor({ state: 'visible' });
    await mobileReviewsPage.waitForFunction(() =>
      document.activeElement?.textContent?.includes('Open Reports'),
    );
    const emptyFocusStyle = await mobileReviewsPage.evaluate(() => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return '';
      return active.className;
    });
    assert.match(emptyFocusStyle, /sy-btn--primary/);
    await assertNoHorizontalOverflow(mobileReviewsPage, 'Mobile decisions resolved');
    await mobileReviewsPage.reload({ waitUntil: 'networkidle' });
    await mobileReviewsPage.waitForSelector('#transaksi-heading');
    await mobileReviewsPage.waitForSelector('#review-tab-resolved');
    assert.equal(await mobileReviewsPage.evaluate(() => window.location.search), '?mode=decisions');
    assert.equal(
      await mobileReviewsPage.locator('#transactions-mode-decision').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      await mobileReviewsPage.locator('#review-tab-pending').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      normalize(await mobileReviewsPage.locator('#review-tab-pending').innerText()),
      'Pending (0)',
    );
    assert.equal(await mobileTransactionsNav.locator('.sy-nav-badge').count(), 0);
    await mobileReviewsPage.locator('#review-tab-resolved').click();
    assert.equal(
      normalize(await mobileReviewsPage.locator('#review-tab-resolved').innerText()),
      'Decided (3)',
    );
    const mobileResolvedMatch = mobileReviewsPage.locator('.resolved-item', {
      hasText: 'GoPay-Gojek',
    });
    await mobileResolvedMatch.locator('button', { hasText: 'Undo' }).click();
    await mobileResolvedMatch.waitFor({ state: 'hidden' });
    assert.equal(normalize(await mobileTransactionsNav.locator('.sy-nav-badge').innerText()), '1');
    assert.equal(
      normalize(await mobileReviewsPage.locator('#review-tab-pending').innerText()),
      'Pending (1)',
    );
    const mobileOnceResolved = mobileReviewsPage.locator('.resolved-item', {
      hasText: 'Internal transfer once',
    });
    await mobileOnceResolved.locator('button', { hasText: 'Change marking' }).click();
    await mobileReviewsPage.locator('#editing-transfer-title').waitFor({ state: 'visible' });
    const mobileEditingCard = mobileReviewsPage
      .locator('.review-section', { has: mobileReviewsPage.locator('#editing-transfer-title') })
      .locator('.review-card');
    await mobileEditingCard.locator('button', { hasText: 'Not an internal transfer' }).click();
    await mobileReviewsPage.waitForFunction(() =>
      document
        .querySelector('#results-live')
        ?.textContent?.includes('Transfer marked as not internal.'),
    );
    await mobileReviewsPage.locator('#editing-transfer-title').waitFor({ state: 'hidden' });
    await mobileReviewsPage
      .locator('.resolved-item', { hasText: 'Not an internal transfer' })
      .first()
      .waitFor({ state: 'visible' });
    await assertNoHorizontalOverflow(mobileReviewsPage, 'Mobile decisions edited');
    await assertContrast(mobileReviewsPage, 'Mobile decisions edited');
    assertCleanRuntime(
      mobileReviews.tracker,
      mobileReviews.cspViolations,
      origin,
      'Mobile decisions flow',
    );
    await mobileReviews.context.close();

    /* ---------- Sidebar redesign: widths, branding, icons, states, accessibility ---------- */
    const sidebar = await newTrackedPage(browser, { width: 1440, height: 1000 });
    const sidebarPage = sidebar.page;
    await sidebarPage.goto(url, { waitUntil: 'networkidle' });
    await waitForHome(sidebarPage);
    await sidebarPage.waitForSelector('[data-empty-state="no-reports"]');

    assert.equal(await sidebarPage.locator('.sy-inbox-btn').count(), 0);
    assert.equal(await sidebarPage.locator('.sy-count').count(), 0);
    assert.equal(await sidebarPage.locator('.sy-nav-badge').count(), 0);
    assert.equal(
      await sidebarPage.locator('.sy-rail__item[href="transactions"]').getAttribute('aria-label'),
      null,
    );

    const sidebarStructure = await sidebarPage.evaluate(() => {
      const rail = document.querySelector('.sy-rail');
      const railItems = [...document.querySelectorAll('.sy-rail__item')];
      const bottomItems = [...document.querySelectorAll('.sy-bottomnav__item')];
      const iconInfo = (item) => {
        const svg = item?.querySelector('svg');
        if (!svg) return null;
        return {
          width: svg.getAttribute('width'),
          height: svg.getAttribute('height'),
          viewBox: svg.getAttribute('viewBox'),
          strokeWidth: svg.getAttribute('stroke-width'),
          strokeLinecap: svg.getAttribute('stroke-linecap'),
          strokeLinejoin: svg.getAttribute('stroke-linejoin'),
          ariaHidden: svg.getAttribute('aria-hidden'),
          className: svg.getAttribute('class') ?? '',
        };
      };
      const mark = document.querySelector('.sy-rail__brand .sy-brand__mark');
      const markRect = mark?.getBoundingClientRect();
      return {
        railFootCount: document.querySelectorAll('.sy-rail__foot, .sy-avatar').length,
        railHasRK: /\bRK\b/.test(rail?.textContent ?? ''),
        railLabels: railItems.map((item) => item.querySelector('span')?.textContent?.trim() ?? ''),
        railHrefs: railItems.map((item) => item.getAttribute('href')),
        bottomLabels: bottomItems.map(
          (item) => item.querySelector('span')?.textContent?.trim() ?? '',
        ),
        bottomHrefs: bottomItems.map((item) => item.getAttribute('href')),
        railIcons: railItems.map(iconInfo),
        bottomIcons: bottomItems.map(iconInfo),
        markSize: markRect ? { width: markRect.width, height: markRect.height } : null,
        brandWord:
          document.querySelector('.sy-rail__brand .sy-brand__word')?.textContent?.trim() ?? '',
        brandAria: document.querySelector('.sy-rail__brand')?.getAttribute('aria-label'),
        footerText: (document.querySelector('.sy-foot')?.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim(),
      };
    });
    const expectedNavLabels = ['Home', 'Cashflow', 'Transactions', 'Reports'];
    const expectedNavHrefs = ['./', 'cashflow', 'transactions', 'reports'];
    const expectedIconClasses = [
      'lucide-house',
      'lucide-waypoints',
      'lucide-receipt-text',
      'lucide-chart-column',
    ];
    assert.deepEqual(sidebarStructure.railLabels, expectedNavLabels);
    assert.deepEqual(sidebarStructure.railHrefs, expectedNavHrefs);
    assert.deepEqual(sidebarStructure.bottomLabels, expectedNavLabels);
    assert.deepEqual(sidebarStructure.bottomHrefs, expectedNavHrefs);
    assert.equal(sidebarStructure.railFootCount, 0);
    assert.equal(sidebarStructure.railHasRK, false);
    assert.equal(sidebarStructure.brandWord, 'rekon.');
    assert.equal(sidebarStructure.brandAria, 'Rekon');
    assert.ok(sidebarStructure.markSize);
    assert.ok(Math.abs(sidebarStructure.markSize.width - 38) < 0.5);
    assert.ok(Math.abs(sidebarStructure.markSize.height - 38) < 0.5);
    assert.equal(sidebarStructure.footerText, 'Local data only · no upload · no telemetry');
    for (const [index, icon] of sidebarStructure.railIcons.entries()) {
      assert.ok(icon, `Rail item ${index} should render an icon.`);
      assert.equal(icon.width, '20');
      assert.equal(icon.height, '20');
      assert.equal(icon.viewBox, '0 0 24 24');
      assert.equal(icon.strokeWidth, '2');
      assert.equal(icon.strokeLinecap, 'round');
      assert.equal(icon.strokeLinejoin, 'round');
      assert.equal(icon.ariaHidden, 'true');
      assert.ok(icon.className.includes(expectedIconClasses[index]));
    }
    for (const [index, icon] of sidebarStructure.bottomIcons.entries()) {
      assert.ok(icon, `Bottom item ${index} should render an icon.`);
      assert.equal(icon.width, '19');
      assert.equal(icon.height, '19');
      assert.equal(icon.viewBox, '0 0 24 24');
      assert.equal(icon.strokeWidth, '2');
      assert.equal(icon.strokeLinecap, 'round');
      assert.equal(icon.strokeLinejoin, 'round');
      assert.equal(icon.ariaHidden, 'true');
      assert.ok(icon.className.includes(expectedIconClasses[index]));
    }

    const sidebarWidths = [1440, 1200, 1199, 1024, 821, 820, 360];
    for (const width of sidebarWidths) {
      await sidebarPage.setViewportSize({ width, height: width <= 820 ? 800 : 900 });
      const layout = await sidebarPage.evaluate(() => {
        const app = document.querySelector('.sy-app');
        const rail = document.querySelector('.sy-rail');
        const brand = document.querySelector('.sy-rail__brand');
        const brandWord = document.querySelector('.sy-rail__brand .sy-brand__word');
        const railWord = document.querySelector('.sy-rail__word');
        const bottom = document.querySelector('.sy-bottomnav');
        const railItems = [...document.querySelectorAll('.sy-rail__item')];
        const labels = railItems.map((item) => item.querySelector('span')).filter(Boolean);
        const railStyle = rail ? getComputedStyle(rail) : null;
        const appStyle = app ? getComputedStyle(app) : null;
        return {
          appDisplay: appStyle?.display ?? '',
          gridColumns: appStyle?.gridTemplateColumns ?? '',
          railDisplay: railStyle?.display ?? '',
          railWidth: rail?.getBoundingClientRect().width ?? 0,
          brandDirection: brand ? getComputedStyle(brand).flexDirection : '',
          brandWordDisplay: brandWord ? getComputedStyle(brandWord).display : '',
          railWordDisplay: railWord ? getComputedStyle(railWord).display : '',
          itemDirection: railItems[0] ? getComputedStyle(railItems[0]).flexDirection : '',
          itemMinHeight: railItems[0]
            ? Number.parseFloat(getComputedStyle(railItems[0]).minHeight)
            : 0,
          itemHeights: railItems.map((item) => item.getBoundingClientRect().height),
          itemOverflow: railItems.map((item) => item.scrollWidth <= item.clientWidth + 1),
          labelWhiteSpace: labels.map((label) => getComputedStyle(label).whiteSpace),
          labelLineCounts: labels.map((label) => label.getClientRects().length),
          labelWidths: labels.map((label) => label.getBoundingClientRect().width),
          bottomDisplay: bottom ? getComputedStyle(bottom).display : '',
          bottomVisible: bottom ? bottom.getBoundingClientRect().height > 0 : false,
        };
      });
      if (width >= 1200) {
        assert.equal(layout.gridColumns.split(' ')[0], '220px', `${width}px: expanded grid`);
        assert.ok(Math.abs(layout.railWidth - 220) < 0.5, `${width}px: rail width 220px`);
        assert.equal(layout.brandDirection, 'row', `${width}px: expanded brand lockup`);
        assert.notEqual(layout.brandWordDisplay, 'none', `${width}px: show wordmark`);
        assert.equal(layout.railWordDisplay, 'none', `${width}px: hide stacked label`);
        assert.equal(layout.itemDirection, 'row', `${width}px: expanded item layout`);
        assert.ok(layout.itemMinHeight >= 44, `${width}px: expanded item min height`);
        assert.ok(
          layout.itemHeights.every((height) => height >= 44),
          `${width}px: expanded link height`,
        );
        assert.ok(
          layout.labelWhiteSpace.every((value) => value === 'nowrap'),
          `${width}px: expanded labels stay on one line`,
        );
        assert.ok(
          layout.labelLineCounts.every((count) => count === 1),
          `${width}px: expanded labels render on one line`,
        );
        assert.ok(
          layout.itemOverflow.every(Boolean),
          `${width}px: expanded labels do not overflow`,
        );
      } else if (width >= 821) {
        assert.equal(layout.gridColumns.split(' ')[0], '86px', `${width}px: slim grid`);
        assert.ok(Math.abs(layout.railWidth - 86) < 0.5, `${width}px: rail width 86px`);
        assert.equal(layout.brandDirection, 'column', `${width}px: stacked brand`);
        assert.equal(layout.brandWordDisplay, 'none', `${width}px: hide expanded wordmark`);
        assert.notEqual(layout.railWordDisplay, 'none', `${width}px: show REKON wordmark`);
        assert.equal(layout.itemDirection, 'column', `${width}px: slim item layout`);
        assert.ok(layout.itemMinHeight >= 59, `${width}px: slim item min height`);
        assert.ok(
          layout.itemHeights.every((height) => height >= 59),
          `${width}px: slim link height`,
        );
        assert.ok(
          layout.labelLineCounts.every((count) => count <= 2),
          `${width}px: slim labels fit in two lines`,
        );
        assert.ok(
          layout.labelWidths.every((labelWidth) => labelWidth <= 60.5),
          `${width}px: slim label width`,
        );
        assert.ok(layout.itemOverflow.every(Boolean), `${width}px: slim labels do not overflow`);
      } else {
        assert.equal(layout.railDisplay, 'none', `${width}px: hide rail`);
        assert.equal(layout.appDisplay, 'block', `${width}px: mobile app layout`);
        assert.equal(layout.bottomDisplay, 'grid', `${width}px: bottom navigation`);
        assert.equal(layout.bottomVisible, true, `${width}px: bottom navigation visible`);
      }
      await assertNoHorizontalOverflow(sidebarPage, `Sidebar ${width}px`);
      if ([1440, 1200, 1199, 1024, 820, 360].includes(width)) {
        await sidebarPage.screenshot({
          path: path.join(workDir, `rekon-sidebar-${width}.png`),
          fullPage: true,
        });
      }
      if ([1440, 1199, 820, 360].includes(width)) {
        await assertContrast(sidebarPage, `Sidebar ${width}px`);
        await assertNoGradients(sidebarPage, `Sidebar ${width}px`);
      }
    }

    await sidebarPage.setViewportSize({ width: 1440, height: 1000 });
    await sidebarPage.mouse.move(700, 500);
    await waitForRailTransitions(sidebarPage);
    const railLinkStyle = (href) =>
      sidebarPage.locator(`.sy-rail__item[href="${href}"]`).evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          backgroundColor: style.backgroundColor,
          color: style.color,
          borderTopColor: style.borderTopColor,
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
          outlineOffset: style.outlineOffset,
          outlineColor: style.outlineColor,
          transitionDuration: style.transitionDuration,
          transitionProperty: style.transitionProperty,
        };
      });
    const durationSeconds = (value) => {
      const parsed = Number.parseFloat(value);
      return value.trim().endsWith('ms') ? parsed / 1000 : parsed;
    };

    const restIdle = await railLinkStyle('cashflow');
    assert.equal(restIdle.backgroundColor, 'rgba(0, 0, 0, 0)');
    assert.equal(restIdle.color, 'rgb(149, 160, 172)');
    assert.equal(restIdle.borderTopColor, 'rgba(0, 0, 0, 0)');
    assert.equal(restIdle.transitionProperty, 'background-color, color, border-color');
    assert.ok(
      restIdle.transitionDuration.split(',').every((value) => {
        const seconds = durationSeconds(value);
        return Math.abs(seconds - 0.14) < 0.001;
      }),
      `Rail transitions should be 140ms, got ${restIdle.transitionDuration}`,
    );
    const activeRest = await railLinkStyle('./');
    assert.equal(activeRest.backgroundColor, 'rgb(200, 245, 63)');
    assert.equal(activeRest.color, 'rgb(11, 15, 5)');
    assert.equal(activeRest.borderTopColor, 'rgba(0, 0, 0, 0)');

    const cashflowLink = sidebarPage.locator('.sy-rail__item[href="cashflow"]');
    await cashflowLink.hover();
    await waitForRailTransitions(sidebarPage);
    const hoverStyle = await railLinkStyle('cashflow');
    assert.equal(hoverStyle.backgroundColor, 'rgb(22, 28, 36)');
    assert.equal(hoverStyle.color, 'rgb(242, 245, 238)');
    assert.equal(hoverStyle.borderTopColor, 'rgba(255, 255, 255, 0.09)');

    const cashflowBox = await cashflowLink.boundingBox();
    assert.ok(cashflowBox);
    await sidebarPage.mouse.move(
      cashflowBox.x + cashflowBox.width / 2,
      cashflowBox.y + cashflowBox.height / 2,
    );
    await sidebarPage.mouse.down();
    await waitForRailTransitions(sidebarPage);
    const pressedStyle = await railLinkStyle('cashflow');
    assert.equal(pressedStyle.backgroundColor, 'rgba(200, 245, 63, 0.14)');
    assert.equal(pressedStyle.color, 'rgb(200, 245, 63)');
    assert.equal(pressedStyle.borderTopColor, 'rgba(0, 0, 0, 0)');
    await sidebarPage.mouse.move(Math.max(2, cashflowBox.x - 10), cashflowBox.y + 10);
    await sidebarPage.mouse.up();
    assert.equal(await sidebarPage.evaluate(() => window.location.pathname), '/');

    const homeLink = sidebarPage.locator('.sy-rail__item[href="./"]');
    await homeLink.hover();
    await waitForRailTransitions(sidebarPage);
    const activeHoverStyle = await railLinkStyle('./');
    assert.equal(activeHoverStyle.backgroundColor, 'rgb(200, 245, 63)');
    assert.equal(activeHoverStyle.color, 'rgb(11, 15, 5)');
    const homeBox = await homeLink.boundingBox();
    assert.ok(homeBox);
    await sidebarPage.mouse.move(homeBox.x + homeBox.width / 2, homeBox.y + homeBox.height / 2);
    await sidebarPage.mouse.down();
    await waitForRailTransitions(sidebarPage);
    const activePressedStyle = await railLinkStyle('./');
    assert.equal(activePressedStyle.backgroundColor, 'rgb(180, 223, 52)');
    assert.equal(activePressedStyle.color, 'rgb(11, 15, 5)');
    await sidebarPage.mouse.move(Math.max(2, homeBox.x - 10), homeBox.y + 10);
    await sidebarPage.mouse.up();
    assert.equal(await sidebarPage.evaluate(() => window.location.pathname), '/');

    await sidebarPage.goto(url, { waitUntil: 'networkidle' });
    await waitForHome(sidebarPage);
    await sidebarPage.waitForSelector('[data-empty-state="no-reports"]');
    await sidebarPage.keyboard.press('Tab');
    const focusHome = await sidebarPage.evaluate(() => {
      const element = document.activeElement;
      if (!(element instanceof HTMLElement)) return null;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const rail = document.querySelector('.sy-rail')?.getBoundingClientRect();
      return {
        href: element.getAttribute('href'),
        className: element.className,
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineOffset: style.outlineOffset,
        outlineColor: style.outlineColor,
        notClipped: rail
          ? rect.left - 4 >= rail.left - 0.5 &&
            rect.right + 4 <= rail.right + 0.5 &&
            rect.top - 4 >= rail.top - 0.5
          : false,
      };
    });
    assert.ok(focusHome);
    assert.equal(focusHome.href, './');
    assert.match(focusHome.className, /is-active/);
    assert.equal(focusHome.outlineStyle, 'solid');
    assert.equal(focusHome.outlineWidth, '2px');
    assert.equal(focusHome.outlineOffset, '2px');
    assert.equal(focusHome.outlineColor, 'rgb(200, 245, 63)');
    assert.equal(focusHome.notClipped, true);

    await sidebarPage.keyboard.press('Tab');
    const focusCashflow = await sidebarPage.evaluate(() => {
      const element = document.activeElement;
      if (!(element instanceof HTMLElement)) return null;
      const style = getComputedStyle(element);
      return {
        href: element.getAttribute('href'),
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineOffset: style.outlineOffset,
        outlineColor: style.outlineColor,
      };
    });
    assert.ok(focusCashflow);
    assert.equal(focusCashflow.href, 'cashflow');
    assert.equal(focusCashflow.outlineStyle, 'solid');
    assert.equal(focusCashflow.outlineWidth, '2px');
    assert.equal(focusCashflow.outlineOffset, '2px');
    assert.equal(focusCashflow.outlineColor, 'rgb(200, 245, 63)');
    await sidebarPage.keyboard.press('Enter');
    await sidebarPage.waitForSelector('#peta-heading');
    assert.equal(await sidebarPage.evaluate(() => window.location.pathname), '/cashflow');
    assert.equal(await sidebarPage.evaluate(() => document.title), 'Cashflow - Rekon');
    assert.equal(
      await sidebarPage.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      'cashflow',
    );
    await waitForRailTransitions(sidebarPage);
    const activeAfterNav = await railLinkStyle('cashflow');
    assert.equal(activeAfterNav.backgroundColor, 'rgb(200, 245, 63)');
    assert.equal(activeAfterNav.color, 'rgb(11, 15, 5)');

    await sidebarPage.setViewportSize({ width: 1440, height: 1000 });
    await sidebarPage.emulateMedia({ forcedColors: 'active', reducedMotion: 'no-preference' });
    await sidebarPage.goto(url, { waitUntil: 'networkidle' });
    await waitForHome(sidebarPage);
    await sidebarPage.waitForSelector('[data-empty-state="no-reports"]');
    await sidebarPage.keyboard.press('Tab');
    const forcedState = await sidebarPage.evaluate(() => {
      const active = document.querySelector('.sy-rail__item.is-active');
      const focused = document.activeElement;
      if (!(active instanceof HTMLElement) || !(focused instanceof HTMLElement)) return null;
      const probe = document.createElement('span');
      probe.style.borderColor = 'Highlight';
      probe.style.outlineColor = 'Highlight';
      document.body.appendChild(probe);
      const probeStyle = getComputedStyle(probe);
      const activeStyle = getComputedStyle(active);
      const focusedStyle = getComputedStyle(focused);
      const result = {
        forced: window.matchMedia('(forced-colors: active)').matches,
        activeBorderColor: activeStyle.borderTopColor,
        highlightBorder: probeStyle.borderTopColor,
        focusOutlineColor: focusedStyle.outlineColor,
        highlightOutline: probeStyle.outlineColor,
        focusedHref: focused.getAttribute('href'),
      };
      probe.remove();
      return result;
    });
    assert.ok(forcedState);
    assert.equal(forcedState.forced, true);
    assert.equal(forcedState.focusedHref, './');
    assert.equal(forcedState.activeBorderColor, forcedState.highlightBorder);
    assert.equal(forcedState.focusOutlineColor, forcedState.highlightOutline);

    await sidebarPage.emulateMedia({ forcedColors: 'none', reducedMotion: 'reduce' });
    const reducedMotionDuration = await sidebarPage
      .locator('.sy-rail__item[href="cashflow"]')
      .evaluate((element) => getComputedStyle(element).transitionDuration);
    assert.ok(
      reducedMotionDuration.split(',').every((value) => Math.abs(durationSeconds(value)) < 0.001),
      `Reduced-motion rail transitions should be disabled, got ${reducedMotionDuration}`,
    );
    await sidebarPage.emulateMedia({ forcedColors: 'none', reducedMotion: 'no-preference' });

    // Pending badge moves to Transactions: inactive/active contrast, expanded/slim/mobile geometry.
    await sidebarPage.setViewportSize({ width: 1440, height: 1000 });
    await sidebarPage.goto(reportsUrl, { waitUntil: 'networkidle' });
    await waitForIdle(sidebarPage);
    await sidebarPage
      .locator('#pdf-input')
      .setInputFiles(
        [
          'review-dup-a.pdf',
          'review-dup-b.pdf',
          'review-gopay.pdf',
          'review-gojek.pdf',
          'review-transfer.pdf',
        ].map((name) => path.join(workDir, name)),
      );
    await waitForCards(sidebarPage, 4);
    await waitForIdle(sidebarPage);
    const badgeCount = Number(
      normalize(
        await sidebarPage.locator('.sy-rail__item[href="transactions"] .sy-nav-badge').innerText(),
      ),
    );
    assert.equal(badgeCount, 3);
    assert.equal(await sidebarPage.locator('.sy-nav-badge').count(), 2);
    assert.equal(
      await sidebarPage.locator('.sy-rail__item[href="transactions"]').getAttribute('aria-label'),
      'Transactions, 3 pending decisions',
    );
    assert.equal(
      await sidebarPage
        .locator('.sy-bottomnav__item[href="transactions"]')
        .getAttribute('aria-label'),
      'Transactions, 3 pending decisions',
    );
    const inactiveBadge = await sidebarPage
      .locator('.sy-rail__item[href="transactions"] .sy-nav-badge')
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return { background: style.backgroundColor, color: style.color };
      });
    assert.equal(inactiveBadge.background, 'rgb(200, 245, 63)');
    assert.equal(inactiveBadge.color, 'rgb(11, 15, 5)');

    await sidebarPage.locator('.sy-rail__item[href="reports"]').click();
    await sidebarPage.waitForSelector('#laporan-heading');
    await sidebarPage.locator('.sy-rail__item[href="transactions"]').click();
    await sidebarPage.waitForSelector('#transaksi-heading');
    await sidebarPage.waitForSelector('#transactions-panel-table');
    assert.equal(
      await sidebarPage.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      'transactions',
    );
    await sidebarPage.locator('#transactions-mode-decision').click();
    await sidebarPage.waitForSelector('#transactions-panel-decision');
    assert.equal(
      await sidebarPage.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      'transactions',
    );
    const activeBadge = await sidebarPage
      .locator('.sy-rail__item.is-active .sy-nav-badge')
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return { background: style.backgroundColor, color: style.color };
      });
    assert.equal(activeBadge.background, 'rgb(11, 15, 5)');
    assert.equal(activeBadge.color, 'rgb(200, 245, 63)');
    await assertContrast(sidebarPage, 'Badge active desktop');

    for (const width of [1440, 1024, 821, 820, 360]) {
      await sidebarPage.setViewportSize({ width, height: width <= 820 ? 800 : 900 });
      await waitForRailTransitions(sidebarPage);
      const badgeLayout = await sidebarPage.evaluate(() => {
        const railItem = document.querySelector('.sy-rail__item[href="transactions"]');
        const bottomItem = document.querySelector('.sy-bottomnav__item[href="transactions"]');
        const railBadge = railItem?.querySelector('.sy-nav-badge');
        const bottomBadge = bottomItem?.querySelector('.sy-nav-badge');
        const railLabel = railItem?.querySelector('span');
        const box = (element) => {
          const rect = element?.getBoundingClientRect();
          return rect
            ? {
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
                left: rect.left,
                width: rect.width,
                height: rect.height,
              }
            : null;
        };
        return {
          railVisible: Boolean(box(railItem)?.width && box(railItem)?.height),
          bottomVisible: Boolean(box(bottomItem)?.width && box(bottomItem)?.height),
          railBadge: box(railBadge),
          bottomBadge: box(bottomBadge),
          railItem: box(railItem),
          bottomItem: box(bottomItem),
          railLabel: box(railLabel),
          railBadgeCount: railItem?.querySelectorAll('.sy-nav-badge').length ?? 0,
          bottomBadgeCount: bottomItem?.querySelectorAll('.sy-nav-badge').length ?? 0,
        };
      });
      if (width > 820) {
        assert.equal(badgeLayout.railVisible, true, `${width}px: rail visible`);
        assert.equal(badgeLayout.railBadgeCount, 1, `${width}px: rail badge`);
        assert.ok(badgeLayout.railBadge, `${width}px: rail badge box`);
        assert.ok(badgeLayout.railItem && badgeLayout.railLabel, `${width}px: rail item and label`);
        assert.ok(
          badgeLayout.railBadge.top >= badgeLayout.railItem.top - 0.5 &&
            badgeLayout.railBadge.bottom <= badgeLayout.railItem.bottom + 0.5 &&
            badgeLayout.railBadge.left >= badgeLayout.railItem.left - 0.5 &&
            badgeLayout.railBadge.right <= badgeLayout.railItem.right + 0.5,
          `${width}px: rail badge fits inside Transactions item`,
        );
        if (width >= 1200) {
          assert.ok(
            badgeLayout.railBadge.left >= badgeLayout.railItem.right - 60,
            `${width}px: expanded badge sits at the right edge`,
          );
          assert.ok(
            Math.abs(
              badgeLayout.railBadge.top +
                badgeLayout.railBadge.height / 2 -
                (badgeLayout.railLabel.top + badgeLayout.railLabel.height / 2),
            ) <= 2,
            `${width}px: expanded badge aligns with label row`,
          );
        } else {
          assert.ok(
            badgeLayout.railBadge.top >= badgeLayout.railLabel.bottom - 0.5,
            `${width}px: slim badge sits below label`,
          );
        }
      } else {
        assert.equal(badgeLayout.railVisible, false, `${width}px: rail hidden`);
        assert.equal(badgeLayout.bottomVisible, true, `${width}px: bottom nav visible`);
        assert.equal(badgeLayout.bottomBadgeCount, 1, `${width}px: bottom badge`);
        assert.ok(badgeLayout.bottomBadge, `${width}px: bottom badge box`);
        assert.ok(badgeLayout.bottomItem, `${width}px: bottom item box`);
        assert.ok(
          badgeLayout.bottomBadge.top >= badgeLayout.bottomItem.top - 0.5 &&
            badgeLayout.bottomBadge.bottom <= badgeLayout.bottomItem.bottom + 0.5 &&
            badgeLayout.bottomBadge.left >= badgeLayout.bottomItem.left - 0.5 &&
            badgeLayout.bottomBadge.right <= badgeLayout.bottomItem.right + 0.5,
          `${width}px: bottom badge fits inside Transactions item`,
        );
      }
      assert.equal(
        await sidebarPage.locator('.sy-rail__item[href="transactions"]').getAttribute('aria-label'),
        'Transactions, 3 pending decisions',
      );
      await assertNoHorizontalOverflow(sidebarPage, `Badge ${width}px`);
      if ([1440, 1024, 820, 360].includes(width)) {
        await assertContrast(sidebarPage, `Badge ${width}px`);
        await sidebarPage.screenshot({
          path: path.join(workDir, `rekon-badge-${width}.png`),
          fullPage: true,
        });
      }
    }

    // Home's Provisional totals action opens the pending queue.
    await sidebarPage.setViewportSize({ width: 1440, height: 1000 });
    await sidebarPage.locator('.sy-rail__item[href="./"]').click();
    await waitForHome(sidebarPage);
    await sidebarPage.waitForSelector('.sy-provisional__summary');
    await sidebarPage.locator('.sy-provisional__summary').click();
    await sidebarPage.locator('.sy-provisional__panel').waitFor({ state: 'visible' });
    const homeDecisionsLink = sidebarPage.locator('.sy-provisional__actions a', {
      hasText: 'Open decisions',
    });
    assert.equal(await homeDecisionsLink.getAttribute('href'), 'transactions?mode=decisions');
    await homeDecisionsLink.click();
    await sidebarPage.waitForSelector('#transaksi-heading');
    await sidebarPage.waitForSelector('.review-card');
    assert.equal(await sidebarPage.evaluate(() => window.location.pathname), '/transactions');
    assert.equal(await sidebarPage.evaluate(() => window.location.search), '?mode=decisions');
    assert.equal(
      await sidebarPage.locator('#transactions-mode-decision').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      await sidebarPage.locator('#review-tab-pending').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      await sidebarPage.locator('.sy-rail__item[aria-current="page"]').getAttribute('href'),
      'transactions',
    );

    assertCleanRuntime(sidebar.tracker, sidebar.cspViolations, origin, 'Sidebar flow');
    await sidebar.context.close();

    console.log('Browser verification passed.');
    console.log(`Screenshots: ${workDir}`);
  } finally {
    if (browser) await browser.close();
    if (server) await server.close();
  }
}

main().catch((error) => {
  console.error('Verifikasi browser gagal:', error);
  process.exitCode = 1;
});
