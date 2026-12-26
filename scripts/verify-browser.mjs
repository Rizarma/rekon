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
} from '../tests/support/pdf-fixture.mjs';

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

async function assertBottomNavDocked(page, label) {
  const layout = await page.locator('.sy-bottomnav').evaluate((nav) => {
    const viewport = window.visualViewport;
    const bottomGap = () =>
      viewport.height + viewport.offsetTop - nav.getBoundingClientRect().bottom;
    window.scrollTo({ top: 0, behavior: 'instant' });
    const topGap = bottomGap();
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    const endGap = bottomGap();
    const contentBottom = document.querySelector('main').getBoundingClientRect().bottom;
    const clearance = nav.getBoundingClientRect().top - contentBottom;
    window.scrollTo({ top: 0, behavior: 'instant' });
    return { topGap, endGap, clearance };
  });
  assert.ok(Math.abs(layout.topGap) <= 1, `${label}: bottom nav gap is ${layout.topGap}px.`);
  assert.ok(
    Math.abs(layout.endGap) <= 1,
    `${label}: bottom nav gap after scrolling is ${layout.endGap}px.`,
  );
  assert.ok(layout.clearance >= -1, `${label}: bottom nav covers the end of the page content.`);
}

function normalize(text) {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

async function textList(locator) {
  return (await locator.allTextContents()).map(normalize);
}

function activeText(page) {
  return page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
}

async function waitForHome(page) {
  await page.waitForSelector('#home-heading', { timeout: 15000 });
}

async function waitForNavTransitions(page) {
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.sy-dock__item, .sy-dock-pill')].every((element) =>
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
  await waitForNavTransitions(page);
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

async function newTrackedPage(browser, viewport, options = {}) {
  const context = await browser.newContext({ viewport, ...options });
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

async function waitForIdle(page) {
  await page.waitForFunction(
    () => {
      const controls = [...document.querySelectorAll('.sy-dropzone, .sy-tx-import')];
      return controls.length > 0 && controls.every((control) => !control.disabled);
    },
    null,
    { timeout: 45000 },
  );
  await page.waitForTimeout(180);
}

async function verifyMobileNav(browser, baseUrl) {
  const mobile = await newTrackedPage(
    browser,
    { width: 360, height: 780 },
    { isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  );
  const { page } = mobile;
  const routes = [
    './',
    'cashflow',
    'transactions?mode=table',
    'transactions?mode=decisions',
    'transactions?mode=sources',
    'missing-mobile-route',
  ];
  try {
    for (const route of routes) {
      await page.goto(new URL(route, baseUrl).href, { waitUntil: 'networkidle' });
      await assertBottomNavDocked(page, `Mobile ${route} without data`);
    }

    await page.goto(new URL('transactions', baseUrl).href, { waitUntil: 'networkidle' });
    await waitForIdle(page);
    await page.locator('#pdf-input').setInputFiles({
      name: 'laporan-bca-sintetis.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(buildBcaStatementPdf()),
    });
    await page.waitForSelector('.transaksi-table');
    await waitForIdle(page);

    for (const route of routes) {
      await page.goto(new URL(route, baseUrl).href, { waitUntil: 'networkidle' });
      await assertBottomNavDocked(page, `Mobile ${route} with data`);
    }
    assertCleanRuntime(mobile.tracker, mobile.cspViolations, new URL(baseUrl).origin, 'Mobile nav');
  } finally {
    await mobile.context.close();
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
    ['bank-lain-sintetis.pdf', buildForeignBankPdf()],
  ]);
  for (const [name, bytes] of fixtures) writeFileSync(path.join(workDir, name), bytes);
  const fixturePath = (name) => path.join(workDir, name);
  const mixedBatch = [
    'laporan-bca-sintetis.pdf',
    'gopay-sintetis.pdf',
    'gojek-sintetis.pdf',
    'selisih-saldo-sintetis.pdf',
    'tanpa-saldo-sintetis.pdf',
    'pindai-sintetis.pdf',
    'bank-lain-sintetis.pdf',
  ].map(fixturePath);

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
    const transactionsUrl = new URL('transactions', url).href;
    browser = await chromium.launch({ executablePath, headless: true });

    await verifyMobileNav(browser, url);
    console.log('Mobile bottom navigation is docked across pages.');
    if (process.argv.includes('--mobile-nav')) return;

    /* ---------- Desktop: Home empty, legacy routes, onboarding Sources ---------- */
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
    await page.waitForSelector('[data-empty-state="no-reports"]');
    assert.deepEqual(await textList(page.locator('.sy-dock__item > span:first-of-type')), [
      'Home',
      'Cashflow',
      'Transactions',
    ]);
    assert.equal(await page.locator('.sy-dock__item[href="reports"]').count(), 0);
    assert.equal(
      await page.locator('.sy-dock__item[aria-current="page"]').getAttribute('href'),
      './',
    );
    assert.equal(await page.locator('.sy-inbox-btn').count(), 0);
    await assertNoHorizontalOverflow(page, 'Desktop Home empty');
    await assertNoGradients(page, 'Desktop Home empty');
    await assertContrast(page, 'Desktop Home empty');

    // Legacy /reports redirects to Transactions Sources onboarding.
    await page.goto(reportsUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sy-dropzone');
    await waitForIdle(page);
    assert.equal(new URL(page.url()).pathname, '/transactions');
    assert.equal(new URL(page.url()).search, '?mode=sources');
    assert.equal(await page.locator('#transaksi-heading').innerText(), 'Transactions');
    assert.deepEqual(
      (await textList(page.locator('.sy-tab'))).map((label) => label.replace(/\s+/g, ' ')),
      ['Sources (0)', 'All transactions', 'Needs decision (0)'],
    );
    assert.equal(await page.locator('.sy-tx-tabs .sy-tab.is-active').innerText(), 'Sources (0)');
    assert.equal(
      await page.locator('.sy-top__tools button').count(),
      0,
      'Topbar has no Import PDF.',
    );
    assert.equal(await page.locator('.sy-tx-tab-row .sy-tabs').count(), 1);
    assert.equal(await page.locator('.sy-tx-tab-row .sy-tx-import').innerText(), 'Import PDF');
    const importBox = await page.locator('.sy-tx-import').boundingBox();
    const tabsBox = await page.locator('.sy-tx-tabs').boundingBox();
    assert.ok(importBox && tabsBox && importBox.x > tabsBox.x + tabsBox.width - 1);
    assert.equal(await page.locator('.view-lead').count(), 0, 'Page lead is removed.');
    assert.equal(await page.locator('.src-onboarding').count(), 1);
    assert.equal(await page.locator('.src-onboarding h2').innerText(), 'Add your first report');
    assert.ok(
      (await page.locator('.sy-dropzone').innerText()).includes('Choose or drop PDFs here'),
    );
    assert.equal(await page.locator('.sy-info-card').count(), 0, 'What Rekon shows is removed.');
    assert.equal(await page.locator('.sy-report-intro').count(), 0);
    assert.equal(
      await page.locator('.sy-storage').count(),
      0,
      'Storage panel is hidden while Sources is empty.',
    );
    await assertNoHorizontalOverflow(page, 'Desktop Sources onboarding');
    await assertNoGradients(page, 'Desktop Sources onboarding');
    await assertContrast(page, 'Desktop Sources onboarding');
    await page.screenshot({ path: path.join(workDir, 'rekon-sources-empty-desktop.png') });

    // Legacy /laporan and /reviews redirects.
    await page.goto(new URL('laporan', url).href, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sy-dropzone');
    assert.equal(new URL(page.url()).search, '?mode=sources');
    await page.goto(new URL('reviews', url).href, { waitUntil: 'networkidle' });
    await page.waitForSelector('#transactions-panel-decision');
    assert.equal(new URL(page.url()).search, '?mode=decisions');
    assert.equal(
      await page.locator('.sy-tx-tabs .sy-tab.is-active').innerText(),
      'Needs decision (0)',
    );
    assert.equal(
      await page.locator('[data-empty-state="no-reports"]').count(),
      1,
      'Needs decision empty state is shown for an explicit zero-report decision view.',
    );
    await page.goto(url + '#/tinjauan', { waitUntil: 'networkidle' });
    await page.waitForSelector('#transactions-panel-decision');
    assert.equal(new URL(page.url()).search, '?mode=decisions');

    // Back to onboarding Sources to import a mixed batch from zero reports.
    await page.goto(transactionsUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sy-dropzone');
    await waitForIdle(page);
    await page.locator('#pdf-input').setInputFiles(mixedBatch);
    await page.waitForSelector('.tp-layout');
    await waitForIdle(page);
    assert.equal(new URL(page.url()).search, '?mode=sources');
    assert.equal(
      await page.locator('.sy-tx-tabs .sy-tab.is-active').innerText(),
      'Sources (7)',
      'Mixed batch auto-routes to Sources and counts every file.',
    );
    assert.deepEqual(await textList(page.locator('.tp-rail .split-nav__btn strong')), [
      'Could not be read',
      'BCA',
      'GoPay',
      'Gojek · Order history',
      'Rules & storage',
    ]);
    assert.equal(await page.locator('.src-status-strip').count(), 0);
    const columnXs = await page.evaluate(() => ({
      rail: document.querySelector('.tp-rail')?.getBoundingClientRect().x ?? 0,
      table: document.querySelector('.tp-table')?.getBoundingClientRect().x ?? 0,
      inspector: document.querySelector('.tp-layout > .ct-sidecar')?.getBoundingClientRect().x ?? 0,
    }));
    assert.ok(
      columnXs.rail < columnXs.table && columnXs.table < columnXs.inspector,
      'Tri-pane audit renders provider rail, statement table, and inspector side by side.',
    );
    await assertNoHorizontalOverflow(page, 'Desktop Sources mixed batch');
    await assertNoGradients(page, 'Desktop Sources mixed batch');
    await assertContrast(page, 'Desktop Sources mixed batch');

    // Provider selection, inspector, collapsible raw rows, and page source dialog.
    await page.locator('.tp-rail .split-nav__btn', { hasText: 'BCA' }).first().click();
    await page.waitForTimeout(120);
    assert.equal(await page.locator('.tp-table tbody tr').count(), 3);
    assert.equal(
      await page.locator('.ct-sidecar__head h3').innerText(),
      'selisih-saldo-sintetis.pdf',
    );
    assert.equal(
      await page.locator('.raw-rows-dialog[open]').count(),
      0,
      'Raw rows dialog is closed by default.',
    );
    assert.ok((await page.locator('.ct-sidecar').innerText()).includes('Balance mismatch'));
    const inspectRawButton = page.locator('.ct-sidecar__foot .sy-btn').first();
    assert.ok((await inspectRawButton.innerText()).includes('Inspect raw rows'));
    await inspectRawButton.click();
    await page.waitForSelector('.raw-rows-dialog[open] .ledger-table');
    assert.equal(
      await page.locator('.raw-rows-dialog').evaluate((element) => element.matches(':modal')),
      true,
      'Raw rows open as a native modal dialog.',
    );
    assert.equal(await page.locator('.ct-raw').count(), 0, 'Raw rows no longer render inline.');
    await page.locator('.raw-rows-dialog .source-page-btn').first().click();
    await page.waitForSelector('.dialog-picker[open]');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    assert.equal(
      await page.locator('.raw-rows-dialog[open]').count(),
      1,
      'Closing the page source picker keeps the raw rows dialog open.',
    );
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.querySelector('.raw-rows-dialog')?.hasAttribute('open'),
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent?.includes('Inspect raw rows')),
      true,
      'Closing the raw rows dialog returns focus to its trigger.',
    );

    // Gojek estimate group and browser data view.
    await page.locator('.tp-rail .split-nav__btn', { hasText: 'Gojek' }).click();
    await page.waitForSelector('#estimates-heading');
    assert.equal(await page.locator('#estimates-heading').innerText(), 'Gojek · Order history');
    assert.ok(
      (await page.locator('.src-inline-note--est').innerText()).includes(
        'Not included in verified totals',
      ),
    );
    assert.ok((await page.locator('.ct-sidecar').innerText()).includes('Estimate'));
    await page.screenshot({ path: path.join(workDir, 'rekon-sources-desktop.png') });

    await page.locator('.tp-rail .split-nav__btn', { hasText: 'Rules & storage' }).click();
    await page.waitForSelector('#stored-rules-title');
    assert.equal(await page.locator('#storage-title').count(), 1);
    await page.locator('.tp-rail .split-nav__btn', { hasText: 'BCA' }).first().click();
    await page.waitForTimeout(120);

    // Delete report dialog and focus restoration.
    await page.locator('.ct-sidecar__foot .sy-btn--danger-quiet').click();
    await page.waitForSelector('dialog[open]');
    assert.equal(await activeText(page), 'Cancel');
    await page.locator('dialog[open] .sy-btn--danger').click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('.sy-tx-tabs .sy-tab.is-active')
          ?.textContent?.includes('Sources (6)'),
      null,
      { timeout: 10000 },
    );
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'sources-table-heading');
    const dump = await readStoreDump(page);
    assert.ok(Array.isArray(dump.reports) && dump.reports.length > 0);
    await assertNoPdfBytesInDump(page, dump);

    // All transactions and Needs decision tabs still work.
    await page.locator('#transactions-mode-table').click();
    await page.waitForSelector('.transaksi-table');
    assert.equal(new URL(page.url()).search, '');
    await assertNoHorizontalOverflow(page, 'Desktop All transactions');
    await assertNoGradients(page, 'Desktop All transactions');
    await page.locator('#transactions-mode-decision').click();
    await page.waitForSelector('#transactions-panel-decision');
    assert.equal(new URL(page.url()).search, '?mode=decisions');
    await page.waitForSelector('#review-tab-pending');
    await page.locator('#transactions-mode-sources').click();
    await page.waitForSelector('.tp-layout');
    assert.equal(new URL(page.url()).search, '?mode=sources');

    // Home and Cashflow routes with stored reports.
    await page.goto(url, { waitUntil: 'networkidle' });
    await waitForHome(page);
    assert.ok((await page.locator('.sy-dock__item.is-active').innerText()).includes('Home'));
    await assertNoHorizontalOverflow(page, 'Desktop Home with data');
    await assertNoGradients(page, 'Desktop Home with data');
    await page.goto(new URL('cashflow', url).href, { waitUntil: 'networkidle' });
    await page.waitForSelector('#peta-heading');
    await assertNoHorizontalOverflow(page, 'Desktop Cashflow');
    await assertNoGradients(page, 'Desktop Cashflow');
    await assertContrast(page, 'Desktop Cashflow');

    // Focus deep links.
    await page.goto(new URL('transactions?mode=sources&focus=rules', url).href, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('#stored-rules-title');
    await page.waitForTimeout(300);
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      'stored-rules-title',
      'focus=rules focuses Saved rules.',
    );
    assert.ok(!page.url().includes('focus='), 'Focus query parameter is cleared.');
    await page.goto(new URL('transactions?mode=sources&focus=estimates', url).href, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('#estimates-heading');
    await page.waitForTimeout(300);
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      'estimates-heading',
      'focus=estimates focuses the estimates heading.',
    );

    // Clear all data returns to Sources onboarding and clears storage.
    await page.locator('.tp-rail .split-nav__btn', { hasText: 'Rules & storage' }).click();
    await page.waitForSelector('.storage-action');
    await page.locator('.storage-action').click();
    await page.waitForSelector('dialog[open]');
    await page.locator('dialog[open] input[type="checkbox"]').check();
    await page.locator('dialog[open] .sy-btn--danger').click();
    await page.waitForSelector('.sy-dropzone');
    await waitForIdle(page);
    assert.equal(new URL(page.url()).search, '?mode=sources');
    assert.equal(await page.locator('.sy-tx-tabs .sy-tab.is-active').innerText(), 'Sources (0)');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'sources-onboarding-title');
    assert.equal(await page.locator('.sy-storage').count(), 0);
    const cleared = await readStoreDump(page);
    assert.deepEqual(cleared, { reports: [], rules: [], meta: [] });
    await assertContrast(page, 'Desktop Sources after clear all');
    assertCleanRuntime(
      desktop.tracker,
      desktop.cspViolations,
      origin,
      'Desktop Home, Sources, Transactions, Cashflow',
    );

    // Clean verified import from zero reports lands on All transactions with a toast.
    await page.goto(transactionsUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sy-dropzone');
    await waitForIdle(page);
    await page.locator('#pdf-input').setInputFiles(fixturePath('laporan-bca-sintetis.pdf'));
    await page.waitForSelector('.transaksi-table');
    await waitForIdle(page);
    assert.equal(new URL(page.url()).search, '');
    assert.equal(
      await page.locator('.sy-tx-tabs .sy-tab.is-active').innerText(),
      'All transactions',
    );
    assert.match(normalize(await page.locator('.app-toast').innerText()), /1 report imported/);
    assert.equal(await page.locator('.sy-tab').first().innerText(), 'Sources (1)');
    await page.locator('#transactions-mode-sources').click();
    await page.waitForSelector('.tp-layout');
    assert.equal(await page.locator('.tp-table tbody tr').count(), 1);
    assert.equal(
      await page.locator('.ct-sidecar__head h3').innerText(),
      'laporan-bca-sintetis.pdf',
    );
    assert.equal(
      await page.locator('#transactions-mode-sources .dot').count(),
      0,
      'Verified-only Sources tab has no warning dot.',
    );
    await page.screenshot({ path: path.join(workDir, 'rekon-sources-verified-desktop.png') });
    assertCleanRuntime(desktop.tracker, desktop.cspViolations, origin, 'Desktop verified import');
    await desktop.context.close();

    /* ---------- Tablet 1024px ---------- */
    const tablet = await newTrackedPage(browser, { width: 1024, height: 900 });
    const tabletPage = tablet.page;
    await tabletPage.goto(url, { waitUntil: 'networkidle' });
    await waitForHome(tabletPage);
    const tabletDockVisible = await tabletPage.locator('.sy-dock-nav').isVisible();
    assert.equal(tabletDockVisible, true, 'Floating dock navbar stays visible at 1024px.');
    await tabletPage.goto(new URL('transactions?mode=sources', url).href, {
      waitUntil: 'networkidle',
    });
    await tabletPage.waitForSelector('.sy-dropzone');
    await waitForIdle(tabletPage);
    await assertNoHorizontalOverflow(tabletPage, 'Tablet Sources onboarding');
    await assertNoGradients(tabletPage, 'Tablet Sources onboarding');
    await tabletPage.locator('#pdf-input').setInputFiles(fixturePath('laporan-bca-sintetis.pdf'));
    await tabletPage.waitForSelector('.transaksi-table');
    await waitForIdle(tabletPage);
    await tabletPage.locator('#transactions-mode-sources').click();
    await tabletPage.waitForSelector('.tp-layout');
    await assertNoHorizontalOverflow(tabletPage, 'Tablet Sources with data');
    await assertNoGradients(tabletPage, 'Tablet Sources with data');
    await assertContrast(tabletPage, 'Tablet Sources with data');
    await tabletPage.screenshot({ path: path.join(workDir, 'rekon-sources-tablet.png') });
    assertCleanRuntime(tablet.tracker, tablet.cspViolations, origin, 'Tablet Sources');
    await tablet.context.close();

    /* ---------- Mobile 360px ---------- */
    const mobile = await newTrackedPage(browser, { width: 360, height: 780 });
    const mobilePage = mobile.page;
    await mobilePage.goto(transactionsUrl, { waitUntil: 'networkidle' });
    await mobilePage.waitForSelector('.sy-dropzone');
    await waitForIdle(mobilePage);
    assert.equal(
      await mobilePage.locator('.sy-tx-tabs .sy-tab.is-active').innerText(),
      'Sources (0)',
    );
    assert.equal(await mobilePage.locator('.sy-tx-import').count(), 1);
    assert.deepEqual(await textList(mobilePage.locator('.sy-bottomnav__item > span')), [
      'Home',
      'Cashflow',
      'Transactions',
    ]);
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Sources onboarding');
    await assertNoGradients(mobilePage, 'Mobile Sources onboarding');
    await assertContrast(mobilePage, 'Mobile Sources onboarding');
    await assertTouchTargets(mobilePage, 'Mobile Sources onboarding', [
      '.sy-tx-import',
      '.sy-dropzone',
      '.sy-tab',
      '.sy-bottomnav__item',
    ]);
    await mobilePage.screenshot({
      path: path.join(workDir, 'rekon-sources-empty-mobile.png'),
      fullPage: false,
    });
    await mobilePage.locator('#pdf-input').setInputFiles(fixturePath('laporan-bca-sintetis.pdf'));
    await mobilePage.waitForSelector('.transaksi-table');
    await waitForIdle(mobilePage);
    assert.equal(
      await mobilePage.locator('.sy-tx-tabs .sy-tab.is-active').innerText(),
      'All transactions',
    );
    await mobilePage.locator('#transactions-mode-sources').click();
    await mobilePage.waitForSelector('.src-mobile-root');
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Sources provider directory');
    await assertNoGradients(mobilePage, 'Mobile Sources provider directory');
    await assertContrast(mobilePage, 'Mobile Sources provider directory');
    await assertTouchTargets(mobilePage, 'Mobile Sources provider directory', [
      '.sy-tx-import',
      '.sy-tab',
      '.src-m-row',
      '.src-m-utility-row',
      '.sy-bottomnav__item',
    ]);
    await mobilePage.locator('.src-mobile-root .src-m-row').first().click();
    await mobilePage.waitForSelector('.src-mobile-provider');
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Sources provider detail');
    await assertNoGradients(mobilePage, 'Mobile Sources provider detail');
    await assertContrast(mobilePage, 'Mobile Sources provider detail');
    await assertTouchTargets(mobilePage, 'Mobile Sources provider detail', [
      '.src-m-back-btn',
      '.src-m-add-btn',
      '.src-m-row',
      '.sy-bottomnav__item',
    ]);
    await mobilePage.locator('.src-mobile-provider .src-m-row').first().click();
    await mobilePage.waitForSelector('.src-drawer-popup');
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Sources audit sheet');
    await assertNoGradients(mobilePage, 'Mobile Sources audit sheet');
    await assertContrast(mobilePage, 'Mobile Sources audit sheet');
    await assertTouchTargets(mobilePage, 'Mobile Sources audit sheet', [
      '.src-drawer-raw-btn',
      '.src-drawer-delete-btn',
      '.src-drawer-close',
    ]);
    await mobilePage.locator('.src-drawer-raw-btn').click();
    await mobilePage.waitForSelector('.src-drawer-raw-body .ledger-table');
    await assertNoHorizontalOverflow(mobilePage, 'Mobile Sources raw rows sheet');
    await assertNoGradients(mobilePage, 'Mobile Sources raw rows sheet');
    await assertContrast(mobilePage, 'Mobile Sources raw rows sheet');
    await assertTouchTargets(mobilePage, 'Mobile Sources raw rows sheet', [
      '.src-drawer-raw-body .source-page-btn',
      '.src-drawer-close',
    ]);
    await mobilePage.screenshot({
      path: path.join(workDir, 'rekon-sources-mobile.png'),
      fullPage: false,
    });
    await mobilePage.keyboard.press('Escape');
    await mobilePage.waitForFunction(() => !document.querySelector('.src-drawer-popup'));
    assertCleanRuntime(mobile.tracker, mobile.cspViolations, origin, 'Mobile Sources');
    await mobile.context.close();

    console.log(
      'Browser verification passed: Home, Transactions (Sources tri-pane), Cashflow, legacy redirects, import routing, raw rows, delete, clear-all, focus deep links, desktop/tablet/mobile.',
    );
  } finally {
    await browser?.close();
    await server?.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
