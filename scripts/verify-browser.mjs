import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';
import { preview } from 'vite';

import {
  buildAmbiguousBankPdf,
  buildBcaStatementPdf,
  buildForeignBankPdf,
  buildGoPayStatementPdf,
  buildGojekOrderHistoryPdf,
  buildImageOnlyPdf,
  buildJeniusCreditCardPdf,
  buildJeniusStatementPdf,
  buildOverflowStatementPdf,
  buildSeaBankStatementPdf,
  buildTahapanStatementPdf,
} from '../tests/support/pdf-fixture.mjs';
import {
  buildBcaFixture,
  buildJeniusCardFixture,
  buildJeniusFixture,
  buildSeaBankFixture,
} from '../tests/support/six-source-fixtures.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const distIndex = path.join(repoRoot, 'dist', 'index.html');

function rp(amount) {
  return Math.round(amount * 100);
}
const distHeaders = path.join(repoRoot, 'dist', '_headers');

function loadPreviewHeaders() {
  assert.ok(
    existsSync(distHeaders),
    'dist/_headers belum ada. Jalankan "pnpm run build" lebih dulu.',
  );
  const headers = {};
  let route = null;
  for (const rawLine of readFileSync(distHeaders, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (/^\s/.test(line)) {
      assert.equal(
        route,
        '/*',
        `Aturan header untuk rute ${route ?? '(tanpa rute)'} belum didukung verifikasi browser.`,
      );
      const colon = line.indexOf(':');
      assert.ok(colon > 0, `Baris header tidak valid: ${line}`);
      const name = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      assert.ok(name && value, `Header tidak boleh kosong: ${line}`);
      headers[name] = value;
    } else {
      route = line.trim();
    }
  }
  assert.match(
    headers['content-security-policy'] ?? '',
    /default-src 'self'/,
    'dist/_headers harus memuat Content-Security-Policy ketat.',
  );
  return headers;
}

async function installCspTracking(context) {
  const violations = [];
  await context.exposeBinding('__rekonCspViolation', (source, violation) => {
    violations.push({
      ...violation,
      pageUrl: source.page?.url() ?? null,
    });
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

function normalize(text) {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

async function textList(locator) {
  return (await locator.allTextContents()).map(normalize);
}

async function rowCells(card, rowIndex) {
  const cells = await card.locator('tbody tr').nth(rowIndex).locator('td').allTextContents();
  return cells.map(normalize);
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

async function openLaporanTab(page) {
  if ((await page.locator('#laporan-heading').count()) === 0) {
    await page.evaluate(() => {
      window.location.hash = '#/laporan';
    });
    await page.waitForSelector('#laporan-heading', { timeout: 10000 });
  }
  await waitForIdle(page);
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
  assert.ok(!serialized.includes('%PDF'), 'Byte PDF tidak boleh tersimpan di IndexedDB.');
  assert.ok(!serialized.includes('JVBERi0'), 'Byte PDF base64 tidak boleh tersimpan.');
  assert.ok(!serialized.includes('data:application/pdf'), 'Data PDF tidak boleh tersimpan.');
  assert.ok(!serialized.includes('"arrayBuffer"'), 'Tidak boleh ada buffer biner tersimpan.');
  assert.ok(!serialized.includes('"buffer"'), 'Tidak boleh ada buffer biner tersimpan.');
  assert.ok(!serialized.includes('"Uint8Array"'), 'Tidak boleh ada larik byte tersimpan.');
  assert.ok(!serialized.includes('"Blob"'), 'Tidak boleh ada Blob tersimpan.');

  // Periksa objek record hidup langsung di browser, bukan hanya hasil JSON.stringify.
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
            const note = (path, reason) => found.push(`${path}: ${reason}`);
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
            const scan = (value, path, depth = 0) => {
              if (value === null || value === undefined) return;
              if (typeof value === 'string') {
                if (value.includes('%PDF')) note(path, 'teks %PDF');
                if (value.includes('JVBERi0')) note(path, 'base64 PDF');
                if (value.includes('data:application/pdf')) note(path, 'data URL PDF');
                return;
              }
              if (typeof value !== 'object') return;
              if (value instanceof ArrayBuffer) {
                note(
                  path,
                  hasPdfHeader(new Uint8Array(value)) ? 'ArrayBuffer %PDF' : 'ArrayBuffer',
                );
                return;
              }
              if (ArrayBuffer.isView(value)) {
                const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
                note(path, hasPdfHeader(bytes) ? 'view biner %PDF' : 'view biner');
                return;
              }
              if (typeof Blob !== 'undefined' && value instanceof Blob) {
                note(path, 'Blob');
                return;
              }
              if (value instanceof Date || value instanceof RegExp) return;
              if (depth > 50 || seen.has(value)) return;
              seen.add(value);
              if (Array.isArray(value)) {
                value.forEach((item, index) => scan(item, `${path}[${index}]`, depth + 1));
                return;
              }
              if (value instanceof Map) {
                let index = 0;
                for (const [key, item] of value) {
                  scan(key, `${path}<key ${index}>`, depth + 1);
                  scan(item, `${path}<value ${index}>`, depth + 1);
                  index += 1;
                }
                return;
              }
              if (value instanceof Set) {
                let index = 0;
                for (const item of value) {
                  scan(item, `${path}<item ${index}>`, depth + 1);
                  index += 1;
                }
                return;
              }
              for (const [key, item] of Object.entries(value)) {
                scan(item, `${path}.${key}`, depth + 1);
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
  assert.deepEqual(findings, [], 'Byte PDF atau biner tidak boleh tersimpan di IndexedDB.');
}

async function activeText(page) {
  return page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
}

async function main() {
  assert.ok(
    existsSync(distIndex),
    'dist/index.html belum ada. Jalankan "pnpm run build" lebih dulu.',
  );

  const executablePath = findBrowser();
  if (!executablePath) {
    console.error(
      'Browser Chromium/Chrome tidak ditemukan. Setel CHROME_PATH lalu jalankan ulang.',
    );
    process.exitCode = 2;
    return;
  }

  const workDir = path.join(tmpdir(), 'rekon-browser-check');
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const tahapanBytes = buildTahapanStatementPdf();
  const seaBankBytes = buildSeaBankStatementPdf();
  const fixtures = new Map([
    ['laporan-bca-sintetis.pdf', buildBcaStatementPdf()],
    ['selisih-saldo-sintetis.pdf', buildBcaStatementPdf({ closingBalance: '9,999,999.00' })],
    ['tanpa-saldo-sintetis.pdf', buildBcaStatementPdf({ omitBalances: true })],
    [
      'terkunci-sintetis.pdf',
      buildBcaStatementPdf({ encrypt: { userPassword: 'sandi-sintetis' } }),
    ],
    ['pindai-sintetis.pdf', buildImageOnlyPdf()],
    ['bank-lain-sintetis.pdf', buildForeignBankPdf()],
    ['rusak-sintetis.pdf', new TextEncoder().encode('ini bukan PDF, hanya teks sintetis')],
    ['tahapan-november-2026-sintetis.pdf', tahapanBytes],
    ['tahapan-usd-sintetis.pdf', buildTahapanStatementPdf({ currency: 'USD' })],
    ['varian-ambigu-sintetis.pdf', buildTahapanStatementPdf({ ambiguousVariant: true })],
    ['nominal-raksasa-sintetis.pdf', buildOverflowStatementPdf()],
    ['seabank-januari-sintetis.pdf', seaBankBytes],
    ['varian-campur-seabank-bca-sintetis.pdf', buildAmbiguousBankPdf()],
  ]);
  for (const [name, bytes] of fixtures) {
    writeFileSync(path.join(workDir, name), bytes);
  }
  // Berkas tambahan untuk menguji pilih ulang PDF dan kuota penuh (semua sintetis).
  writeFileSync(path.join(workDir, 'nama-baru-tahapan.pdf'), tahapanBytes);
  mkdirSync(path.join(workDir, 'nama-sama'), { recursive: true });
  writeFileSync(
    path.join(workDir, 'nama-sama', 'tahapan-november-2026-sintetis.pdf'),
    seaBankBytes,
  );
  writeFileSync(
    path.join(workDir, 'tambahan-sintetis.pdf'),
    buildTahapanStatementPdf({ currency: 'SGD' }),
  );
  writeFileSync(
    path.join(workDir, 'tambahan-kedua-sintetis.pdf'),
    buildTahapanStatementPdf({ currency: 'EUR' }),
  );
  // Berkas Jenius sintetis: dua susunan setara dan satu berkas dengan selisih saldo di blok Saver.
  writeFileSync(
    path.join(workDir, 'jenius-format-lama-sintetis.pdf'),
    buildJeniusStatementPdf({ format: 'lama' }),
  );
  writeFileSync(
    path.join(workDir, 'jenius-format-baru-sintetis.pdf'),
    buildJeniusStatementPdf({ format: 'baru' }),
  );
  writeFileSync(
    path.join(workDir, 'jenius-saver-selisih-sintetis.pdf'),
    buildJeniusStatementPdf({
      format: 'lama',
      mismatch: { account: 'Saver', currency: 'IDR', closing: '4,999,000.00' },
    }),
  );
  // Berkas Jenius Kartu Kredit sintetis: tagihan November dan tagihan Januari lintas tahun.
  writeFileSync(path.join(workDir, 'jenius-cc-sintetis.pdf'), buildJeniusCreditCardPdf());
  writeFileSync(
    path.join(workDir, 'jenius-cc-rollover-sintetis.pdf'),
    buildJeniusCreditCardPdf({ rollover: true }),
  );
  // Berkas GoPay sintetis: dua blok dompet, ID terpotong lintas baris dan lintas halaman.
  writeFileSync(path.join(workDir, 'gopay-desember-sintetis.pdf'), buildGoPayStatementPdf());
  // Berkas riwayat pesanan Gojek sintetis: memuat baris alamat yang wajib dibuang parser.
  writeFileSync(
    path.join(workDir, 'riwayat-pesanan-gojek-sintetis.pdf'),
    buildGojekOrderHistoryPdf(),
  );

  // Berkas Home Sinyal v2 sintetis: dua bulan, transfer internal, kartu lintas bulan, dan USD.
  writeFileSync(
    path.join(workDir, 'home-bca-nov-sintetis.pdf'),
    buildBcaFixture({
      periodLabel: 'NOVEMBER 2026',
      openingMinor: rp(2_000_000),
      rows: [
        { date: '2026-11-01', description: 'GAJI NOVEMBER SINTETIS', minor: rp(5_000_000) },
        { date: '2026-11-10', description: 'PEMBAYARAN KARTU KREDIT', minor: -rp(500_000) },
        { date: '2026-11-15', description: 'KOPI NOVEMBER SINTETIS', minor: -rp(30_000) },
      ],
    }),
  );
  writeFileSync(
    path.join(workDir, 'home-bca-des-sintetis.pdf'),
    buildBcaFixture({
      periodLabel: 'DESEMBER 2026',
      openingMinor: rp(6_470_000),
      rows: [
        { date: '2026-12-01', description: 'GAJI DESEMBER SINTETIS', minor: rp(8_000_000) },
        { date: '2026-12-04', description: 'TRANSFER KE REK-SEABANK-01', minor: -rp(300_000) },
        { date: '2026-12-04', description: 'ADMIN TRANSFER', minor: -rp(2_500) },
        { date: '2026-12-06', description: 'KOPI DESEMBER SINTETIS', minor: -rp(45_000) },
        { date: '2026-12-08', description: 'TARIK TUNAI ATM', minor: -rp(200_000) },
      ],
    }),
  );
  writeFileSync(
    path.join(workDir, 'home-seabank-des-sintetis.pdf'),
    buildSeaBankFixture({
      openingMinor: rp(1_000_000),
      rows: [{ date: '2026-12-04', description: 'TERIMA TRANSFER BCA', minor: rp(300_000) }],
    }),
  );
  writeFileSync(
    path.join(workDir, 'home-jenius-usd-des-sintetis.pdf'),
    buildJeniusFixture({
      format: 'baru',
      periodLabel: '01/12/2026 - 31/12/2026',
      blocks: [
        {
          account: 'Dolar Baru',
          currency: 'USD',
          openingMinor: 1_000_000,
          rows: [
            { date: '2026-12-10', description: 'KOPI LUAR NEGERI SINTETIS', minor: -rp(1_250) },
          ],
        },
      ],
    }),
  );
  writeFileSync(
    path.join(workDir, 'home-kartu-okt-sintetis.pdf'),
    buildJeniusCardFixture({
      titleMonth: 'OKTOBER 2026',
      statementDate: '26 Oktober 2026',
      dueDate: '11 November 2026',
      openingMinor: 0,
      closingMinor: rp(500_000),
      rows: [
        {
          date: '2026-10-20',
          description: 'BELANJA LINTAS BULAN KARTU',
          minor: -rp(500_000),
        },
      ],
    }),
  );
  writeFileSync(
    path.join(workDir, 'home-kartu-nov-sintetis.pdf'),
    buildJeniusCardFixture({
      titleMonth: 'NOVEMBER 2026',
      statementDate: '26 November 2026',
      dueDate: '11 Desember 2026',
      openingMinor: rp(500_000),
      closingMinor: 0,
      rows: [{ date: '2026-11-10', description: 'PEMBAYARAN KARTU KREDIT', minor: rp(500_000) }],
    }),
  );

  const screenshotPath = path.join(workDir, 'rekon-import.png');
  const detailScreenshotPath = path.join(workDir, 'rekon-data-tersimpan.png');
  const jeniusScreenshotPath = path.join(workDir, 'rekon-jenius.png');
  const ccScreenshotPath = path.join(workDir, 'rekon-jenius-cc.png');
  const gopayScreenshotPath = path.join(workDir, 'rekon-gopay.png');
  const gojekScreenshotPath = path.join(workDir, 'rekon-gojek.png');
  const mobileGojekScreenshotPath = path.join(workDir, 'rekon-gojek-mobile.png');
  const homeDesktopScreenshotPath = path.join(workDir, 'rekon-home-sinyal.png');
  const homeMobileScreenshotPath = path.join(workDir, 'rekon-home-sinyal-mobile.png');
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

    browser = await chromium.launch({ executablePath, headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const cspViolations = await installCspTracking(context);
    const page = await context.newPage();

    const requests = [];
    const consoleErrors = [];
    const pageErrors = [];
    const failedResponses = [];
    const failedRequests = [];
    page.on('request', (request) => {
      requests.push({ url: request.url(), method: request.method() });
    });
    page.on('requestfailed', (request) => {
      failedRequests.push(`${request.url()} (${request.failure()?.errorText ?? 'gagal'})`);
    });
    page.on('response', (response) => {
      if (response.status() >= 400) {
        failedResponses.push(`${response.status()} ${response.url()}`);
      }
    });
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));

    /* ---------- 1. Halaman baru: copy penyimpanan & panel kosong ---------- */
    const initialResponse = await page.goto(url, { waitUntil: 'networkidle' });
    assert.ok(initialResponse, 'Halaman awal harus bisa dibuka.');
    const responseHeaders = initialResponse.headers();
    for (const [name, value] of Object.entries(previewHeaders)) {
      assert.equal(
        responseHeaders[name],
        value,
        `Header ${name} dari dist/_headers harus diterapkan server pratinjau.`,
      );
    }
    await waitForIdle(page);
    assert.match(normalize(await page.locator('h1').innerText()), /Periksa mutasi rekening/);
    assert.match(normalize(await page.locator('.dropzone').innerText()), /Pilih berkas PDF/);
    const initialText = normalize(await page.locator('body').innerText());
    assert.match(initialText, /Tersimpan di browser ini/);
    assert.match(initialText, /Data tersimpan di browser ini/);
    assert.match(
      initialText,
      /Hasil impor tersimpan otomatis di browser ini dan bisa dihapus kapan saja\./,
    );
    assert.match(initialText, /Data tersimpan di browser ini sampai Anda menghapusnya\./);
    assert.doesNotMatch(initialText, /Bersihkan hasil/);
    assert.doesNotMatch(initialText, /Tanpa data tersimpan/);
    assert.doesNotMatch(initialText, /menghapus hasil/);
    assert.equal(
      normalize(await page.locator('.storage-counts').innerText()),
      'Belum ada data tersimpan. Hasil impor akan tersimpan otomatis di browser ini.',
    );
    assert.equal(await page.locator('.storage-action').isDisabled(), true);
    assert.equal(await page.locator('.page.page--has-data').count(), 0);
    assert.equal(await page.locator('.result-card').count(), 0);
    assert.match(normalize(await page.locator('.info-card').innerText()), /Mutasi terbaca/);
    const beforeUploadRequests = requests.length;
    assert.ok(
      requests.every((request) => new URL(request.url).origin === origin),
      'Halaman awal memuat sumber di luar origin lokal.',
    );

    /* ---------- 2. Impor batch campuran: 13 kartu, 7 tersimpan, 6 tidak ---------- */
    await page
      .locator('#pdf-input')
      .setInputFiles([...fixtures.keys()].map((name) => path.join(workDir, name)));
    await waitForCards(page, 13);
    await waitForIdle(page);

    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '13 berkas · 18 halaman',
    );
    const cards = page.locator('.result-card');
    assert.deepEqual(await textList(cards.locator('.status-badge')), [
      'Terverifikasi',
      'Perlu ditinjau',
      'Perlu ditinjau',
      'Ditolak',
      'Ditolak',
      'Ditolak',
      'Ditolak',
      'Terverifikasi',
      'Terverifikasi',
      'Ditolak',
      'Perlu ditinjau',
      'Terverifikasi',
      'Ditolak',
    ]);
    assert.deepEqual(await textList(cards.locator('.save-state')), [
      'Tersimpan',
      'Tersimpan',
      'Tersimpan',
      'Tidak disimpan',
      'Tidak disimpan',
      'Tidak disimpan',
      'Tidak disimpan',
      'Tersimpan',
      'Tersimpan',
      'Tidak disimpan',
      'Tersimpan',
      'Tersimpan',
      'Tidak disimpan',
    ]);
    assert.equal(
      normalize(await page.locator('.storage-counts').innerText()).startsWith(
        '7 laporan · 35 transaksi',
      ),
      true,
    );

    const summaryPanel = page.locator('.batch-summary');
    const verifiedText = normalize(await summaryPanel.locator('.summary-bucket-ok').innerText());
    assert.match(verifiedText, /Terverifikasi/);
    assert.match(verifiedText, /4 berkas/);
    assert.match(verifiedText, /25 transaksi/);
    assert.match(
      verifiedText,
      /IDR.*19 transaksi.*Masuk Rp1\.865\.500,00.*Keluar Rp1\.229\.600,00/,
    );
    assert.match(verifiedText, /USD.*6 transaksi.*Masuk USD 600\.000,00.*Keluar USD 350\.500,00/);
    assert.doesNotMatch(verifiedText, /selisih-saldo-sintetis\.pdf/);

    const mismatchText = normalize(
      await summaryPanel.locator('.summary-bucket-danger').innerText(),
    );
    assert.match(mismatchText, /Selisih/);
    assert.match(mismatchText, /2 berkas/);
    assert.match(mismatchText, /7 transaksi/);
    assert.match(mismatchText, /IDR.*7 transaksi.*Masuk Rp180\.143\.985\.844\.819,82/);
    assert.match(mismatchText, /Keluar Rp425\.500,00/);
    assert.match(mismatchText, /Diharapkan Rp1\.324\.500,00/);
    assert.match(mismatchText, /Tercatat Rp9\.999\.999,00/);
    assert.match(mismatchText, /Selisih \+Rp8\.675\.499,00/);

    const unverifiedText = normalize(
      await summaryPanel.locator('.summary-bucket-warning').innerText(),
    );
    assert.match(unverifiedText, /Belum terverifikasi/);
    assert.match(unverifiedText, /1 berkas/);
    assert.match(unverifiedText, /3 transaksi/);
    assert.match(unverifiedText, /Masuk Rp750\.000,00/);
    assert.match(unverifiedText, /Keluar Rp250\.000,00/);
    assert.doesNotMatch(unverifiedText, /Rp425\.500,00/);

    const rejectedText = normalize(await summaryPanel.locator('.summary-bucket-muted').innerText());
    assert.match(rejectedText, /Ditolak/);
    assert.match(rejectedText, /6 berkas/);
    assert.match(rejectedText, /Tidak ada transaksi dari berkas ini yang dipakai/);
    assert.doesNotMatch(rejectedText, /Rp/);

    const validCard = cards.nth(0);
    assert.equal(normalize(await validCard.locator('h3').innerText()), 'laporan-bca-sintetis.pdf');
    assert.equal(
      normalize(await validCard.locator('.file-meta').innerText()),
      'BCA · Rekening Tahapan · Periode Januari 2026 · 5 transaksi · 2 halaman',
    );
    assert.equal(
      normalize(await validCard.locator('.card-hint').innerText()),
      'Halaman sumber bisa dibuka dengan memilih ulang PDF aslinya.',
    );
    assert.equal(await validCard.locator('tbody tr').count(), 5);
    const validRow0 = await rowCells(validCard, 0);
    assert.deepEqual(validRow0.slice(0, 6), [
      '02/01/2026',
      'TRSF E-BANKING DB 0201/WS0001',
      'Rp250.000,00',
      '—',
      '-Rp250.000,00',
      'Rp750.000,00',
    ]);
    assert.match(validRow0[6] ?? '', /laporan-bca-sintetis\.pdf\s*Halaman 1$/);
    const lintasHalaman = await rowCells(validCard, 3);
    assert.equal(lintasHalaman[0], '05/01/2026');
    assert.equal(
      lintasHalaman[1],
      'TRSF E-BANKING DB 0501/WS0003 KETERANGAN LANJUTAN LINTAS HALAMAN',
    );
    assert.equal(lintasHalaman[2], 'Rp75.500,00');
    assert.equal(lintasHalaman[4], '-Rp75.500,00');
    assert.equal(lintasHalaman[5], 'Rp1.074.500,00');
    assert.match(lintasHalaman[6] ?? '', /laporan-bca-sintetis\.pdf\s*Halaman 1\s*Halaman 2$/);
    await validCard
      .locator('button[aria-label="Buka halaman 2 dari laporan-bca-sintetis.pdf"]')
      .first()
      .waitFor();
    const validRow4 = await rowCells(validCard, 4);
    assert.deepEqual(validRow4.slice(0, 6), [
      '06/01/2026',
      'SETORAN TUNAI',
      '—',
      'Rp250.000,00',
      '+Rp250.000,00',
      'Rp1.324.500,00',
    ]);
    assert.match(validRow4[6] ?? '', /laporan-bca-sintetis\.pdf\s*Halaman 2$/);
    assert.match(
      normalize(await validCard.locator('.balance-facts').innerText()),
      /Rp1\.000\.000,00/,
    );
    assert.match(
      normalize(await validCard.locator('.balance-facts').innerText()),
      /Rp1\.324\.500,00/,
    );
    assert.match(normalize(await validCard.locator('.validation').innerText()), /Saldo cocok/);

    const mismatchCard = cards.nth(1);
    assert.equal(await mismatchCard.locator('tbody tr').count(), 5);
    assert.match(
      normalize(await mismatchCard.locator('.validation').innerText()),
      /Saldo tidak cocok/,
    );
    assert.match(
      normalize(await mismatchCard.locator('.warnings').innerText()),
      /Saldo awal ditambah seluruh mutasi menghasilkan Rp1\.324\.500,00, sedangkan saldo akhir tercatat Rp9\.999\.999,00/,
    );

    const tanpaSaldoCard = cards.nth(2);
    assert.equal(
      normalize(await tanpaSaldoCard.locator('h3').innerText()),
      'tanpa-saldo-sintetis.pdf',
    );
    assert.equal(await tanpaSaldoCard.locator('tbody tr').count(), 3);
    const tanpaSaldoRow0 = await rowCells(tanpaSaldoCard, 0);
    assert.deepEqual(tanpaSaldoRow0.slice(0, 6), [
      '02/01/2026',
      'TRSF E-BANKING DB 0201/WS0001',
      'Rp250.000,00',
      '—',
      '-Rp250.000,00',
      'Tidak tersedia',
    ]);
    assert.match(tanpaSaldoRow0[6] ?? '', /tanpa-saldo-sintetis\.pdf\s*Halaman 1$/);
    assert.match(
      normalize(await tanpaSaldoCard.locator('.balance-facts').innerText()),
      /saldo awal Tidak tersedia.*saldo akhir Tidak tersedia/i,
    );
    assert.match(
      normalize(await tanpaSaldoCard.locator('.validation').innerText()),
      /Saldo belum terverifikasi/,
    );
    assert.match(
      normalize(await tanpaSaldoCard.locator('.warnings').innerText()),
      /pemeriksaan saldo belum dapat dilakukan/,
    );

    assert.match(normalize(await cards.nth(3).innerText()), /terkunci dengan kata sandi/);
    assert.match(normalize(await cards.nth(4).innerText()), /pindai/);
    assert.match(normalize(await cards.nth(5).innerText()), /Format laporan belum dikenali/);
    assert.match(normalize(await cards.nth(6).innerText()), /rusak atau bukan PDF/);
    assert.equal(await cards.nth(3).locator('table').count(), 0);
    assert.deepEqual(await textList(cards.locator('.status-reason')), [
      'Terkunci kata sandi',
      'PDF pindai tanpa teks',
      'Format laporan tidak dikenal',
      'Berkas rusak atau bukan PDF',
      'Varian laporan ambigu',
      'Varian laporan ambigu',
    ]);

    const tahapanCard = cards.nth(7);
    assert.equal(
      normalize(await tahapanCard.locator('h3').innerText()),
      'tahapan-november-2026-sintetis.pdf',
    );
    assert.equal(
      normalize(await tahapanCard.locator('.file-meta').innerText()),
      'BCA · Rekening Tahapan · Periode November 2026 · 6 transaksi · 2 halaman',
    );
    assert.equal(await tahapanCard.locator('tbody tr').count(), 6);
    const tahapanRow0 = await rowCells(tahapanCard, 0);
    assert.deepEqual(tahapanRow0.slice(0, 6), [
      '02/11/2026',
      'TRSF E-BANKING DB 0201/WS0001 REF 123456',
      'Rp250.000,00',
      '—',
      '-Rp250.000,00',
      'Rp750.000,00',
    ]);
    assert.match(tahapanRow0[6] ?? '', /tahapan-november-2026-sintetis\.pdf\s*Halaman 1$/);
    const tahapanBiaya = await rowCells(tahapanCard, 1);
    assert.equal(tahapanBiaya[2], 'Rp15.000,00');
    assert.equal(tahapanBiaya[4], '-Rp15.000,00');
    assert.equal(tahapanBiaya[5], 'Rp735.000,00');
    const tahapanLintas = await rowCells(tahapanCard, 3);
    assert.equal(tahapanLintas[0], '05/11/2026');
    assert.equal(
      tahapanLintas[1],
      'TRSF E-BANKING DB 0501/WS0002 TANGGAL :06/11 KETERANGAN LANJUTAN LINTAS HALAMAN',
    );
    assert.equal(tahapanLintas[2], 'Rp75.500,00');
    assert.equal(tahapanLintas[4], '-Rp75.500,00');
    assert.equal(tahapanLintas[5], 'Rp1.159.500,00');
    assert.match(
      tahapanLintas[6] ?? '',
      /tahapan-november-2026-sintetis\.pdf\s*Halaman 1\s*Halaman 2$/,
    );
    const tahapanRow4 = await rowCells(tahapanCard, 4);
    assert.deepEqual(tahapanRow4.slice(0, 6), [
      '06/11/2026',
      'SETORAN TUNAI',
      '—',
      'Rp100.000,00',
      '+Rp100.000,00',
      'Rp1.259.500,00',
    ]);
    assert.match(tahapanRow4[6] ?? '', /tahapan-november-2026-sintetis\.pdf\s*Halaman 2$/);
    assert.match(normalize(await tahapanCard.locator('.validation').innerText()), /Saldo cocok/);
    assert.match(
      normalize(await tahapanCard.locator('.balance-facts').innerText()),
      /Rp1\.000\.000,00.*Rp1\.249\.500,00/,
    );

    const tahapanUsdCard = cards.nth(8);
    assert.equal(
      normalize(await tahapanUsdCard.locator('.file-meta').innerText()),
      'BCA · Rekening Tahapan · Periode November 2026 · 6 transaksi · 2 halaman',
    );
    const tahapanUsdRow0 = await rowCells(tahapanUsdCard, 0);
    assert.deepEqual(tahapanUsdRow0.slice(0, 6), [
      '02/11/2026',
      'TRSF E-BANKING DB 0201/WS0001 REF 123456',
      'USD 250.000,00',
      '—',
      '-USD 250.000,00',
      'USD 750.000,00',
    ]);
    assert.match(tahapanUsdRow0[6] ?? '', /tahapan-usd-sintetis\.pdf\s*Halaman 1$/);
    assert.match(normalize(await tahapanUsdCard.locator('.validation').innerText()), /Saldo cocok/);

    const ambiguousCard = cards.nth(9);
    assert.equal(
      normalize(await ambiguousCard.locator('.file-meta').innerText()),
      'Tidak ada transaksi terbaca · Periode tidak tersedia · 2 halaman',
    );
    assert.match(normalize(await ambiguousCard.innerText()), /Varian laporan ambigu/);
    assert.match(normalize(await ambiguousCard.innerText()), /tidak dapat dipastikan/);
    assert.equal(await ambiguousCard.locator('table').count(), 0);

    const overflowCard = cards.nth(10);
    assert.equal(
      normalize(await overflowCard.locator('h3').innerText()),
      'nominal-raksasa-sintetis.pdf',
    );
    assert.equal(
      normalize(await overflowCard.locator('.file-meta').innerText()),
      'BCA · Rekening Tahapan · Periode Januari 2026 · 2 transaksi · 1 halaman',
    );
    assert.equal(await overflowCard.locator('tbody tr').count(), 2);
    const overflowRow0 = await rowCells(overflowCard, 0);
    assert.deepEqual(overflowRow0.slice(0, 6), [
      '02/01/2026',
      'KREDIT BESAR SINTETIS SATU',
      '—',
      'Rp90.071.992.547.409,91',
      '+Rp90.071.992.547.409,91',
      'Tidak tersedia',
    ]);
    assert.match(overflowRow0[6] ?? '', /nominal-raksasa-sintetis\.pdf\s*Halaman 1$/);
    const overflowText = normalize(await overflowCard.innerText());
    assert.match(overflowText, /Rp180\.143\.985\.094\.819,82/);
    assert.match(overflowText, /melebihi batas bilangan bulat aman/);
    assert.match(overflowText, /Saldo tidak cocok/);

    const seaBankCard = cards.nth(11);
    assert.equal(
      normalize(await seaBankCard.locator('h3').innerText()),
      'seabank-januari-sintetis.pdf',
    );
    assert.equal(
      normalize(await seaBankCard.locator('.file-meta').innerText()),
      'SeaBank · Rekening Tabungan · Periode Januari 2026 · 8 transaksi · 2 halaman',
    );
    assert.equal(await seaBankCard.locator('tbody tr').count(), 8);
    assert.deepEqual(await textList(seaBankCard.locator('.entry-tag')), [
      'Transfer',
      'Pembayaran',
      'Bunga',
      'Pajak',
      'Transfer',
      'Pembayaran',
      'Bunga',
      'Pajak',
    ]);
    const seaBankRow0 = await rowCells(seaBankCard, 0);
    assert.deepEqual(seaBankRow0.slice(0, 6), [
      '02/01/2026',
      'Transfer TRANSFER KE REKENING TABUNGAN LAIN A/N NASABAH CONTOH',
      'Rp250.000,00',
      '—',
      '-Rp250.000,00',
      'Rp750.000,00',
    ]);
    assert.match(seaBankRow0[6] ?? '', /seabank-januari-sintetis\.pdf\s*Halaman 1$/);
    const seaBankLintas = await rowCells(seaBankCard, 5);
    assert.equal(seaBankLintas[0], '07/01/2026');
    assert.equal(seaBankLintas[1], 'Pembayaran PEMBAYARAN BELANJA ONLINE TOKO SINTETIS CONTOH');
    assert.equal(seaBankLintas[2], 'Rp75.500,00');
    assert.equal(seaBankLintas[4], '-Rp75.500,00');
    assert.equal(seaBankLintas[5], 'Rp1.059.500,00');
    assert.match(seaBankLintas[6] ?? '', /seabank-januari-sintetis\.pdf\s*Halaman 1\s*Halaman 2$/);
    const seaBankRow6 = await rowCells(seaBankCard, 6);
    assert.deepEqual(seaBankRow6.slice(0, 6), [
      '08/01/2026',
      'Bunga BUNGA TABUNGAN',
      '—',
      'Rp3.000,00',
      '+Rp3.000,00',
      'Rp1.062.500,00',
    ]);
    assert.match(seaBankRow6[6] ?? '', /seabank-januari-sintetis\.pdf\s*Halaman 2$/);
    assert.match(normalize(await seaBankCard.locator('.validation').innerText()), /Saldo cocok/);
    assert.match(
      normalize(await seaBankCard.locator('.balance-facts').innerText()),
      /Rp1\.000\.000,00.*Rp1\.061\.900,00/,
    );

    const campurCard = cards.nth(12);
    assert.equal(
      normalize(await campurCard.locator('.file-meta').innerText()),
      'Tidak ada transaksi terbaca · Periode tidak tersedia · 1 halaman',
    );
    assert.match(normalize(await campurCard.innerText()), /BCA dan SeaBank/);
    assert.match(normalize(await campurCard.innerText()), /tidak dapat dipastikan/);
    assert.equal(await campurCard.locator('table').count(), 0);

    /* ---------- 3. Isi IndexedDB: hanya hasil ekstraksi, tanpa byte PDF ---------- */
    let dump = await readStoreDump(page);
    assert.equal(dump.reports.length, 7);
    assert.equal(dump.rules.length, 1);
    assert.equal(dump.rules[0].key, 'default');
    assert.deepEqual(dump.rules[0].value, {
      version: 4,
      rules: [],
      ownership: {},
      categories: {},
      projectTags: {},
      dedupe: {},
      matches: {},
      transferDecisions: {},
      rememberedAccounts: {},
      categoryCorrections: {},
      merchantRules: [],
      projectTagNames: [],
    });
    assert.equal(dump.meta.length, 1);
    assert.equal(typeof dump.meta[0].lastSavedAt, 'string');
    const savedIds = dump.reports.map((report) => report.id);
    assert.equal(new Set(savedIds).size, 7);
    assert.ok(dump.reports.every((report) => /^[0-9a-f]{64}$/.test(report.fingerprint)));
    assert.ok(dump.reports.every((report) => Array.isArray(report.pageFingerprints)));
    await assertNoPdfBytesInDump(page, dump);

    const browserStorage = await page.evaluate(async () => ({
      localStorage: localStorage.length,
      sessionStorage: sessionStorage.length,
      databases: (await indexedDB.databases()).map((entry) => entry.name),
      caches: typeof caches === 'undefined' ? 0 : (await caches.keys()).length,
    }));
    assert.deepEqual(browserStorage, {
      localStorage: 0,
      sessionStorage: 0,
      databases: ['rekon'],
      caches: 0,
    });
    assert.equal(
      requests.length,
      beforeUploadRequests,
      'Impor tidak boleh memicu permintaan jaringan.',
    );
    await page.screenshot({ path: screenshotPath, fullPage: true });

    /* ---------- 4. Muat ulang: 7 laporan tersimpan kembali ---------- */
    await page.reload({ waitUntil: 'networkidle' });
    await openLaporanTab(page);
    await waitForCards(page, 7);
    const afterReloadCount = requests.length;
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '7 berkas · 13 halaman',
    );
    assert.equal(await page.locator('.page.page--has-data').count(), 1);
    assert.equal(await page.locator('.hero-lead').isVisible(), false);
    assert.equal(await page.locator('.hero-points').isVisible(), false);
    assert.equal(await page.locator('.info-card').count(), 0);
    const reloadedCards = page.locator('.result-card');
    assert.deepEqual(await textList(reloadedCards.locator('h3')), [
      'laporan-bca-sintetis.pdf',
      'selisih-saldo-sintetis.pdf',
      'tanpa-saldo-sintetis.pdf',
      'tahapan-november-2026-sintetis.pdf',
      'tahapan-usd-sintetis.pdf',
      'nominal-raksasa-sintetis.pdf',
      'seabank-januari-sintetis.pdf',
    ]);
    assert.deepEqual(await textList(reloadedCards.locator('.status-badge')), [
      'Terverifikasi',
      'Perlu ditinjau',
      'Perlu ditinjau',
      'Terverifikasi',
      'Terverifikasi',
      'Perlu ditinjau',
      'Terverifikasi',
    ]);
    assert.deepEqual(
      await textList(reloadedCards.locator('.save-state')),
      Array(7).fill('Tersimpan'),
    );
    const reloadedPanel = normalize(await page.locator('.storage-counts').innerText());
    assert.match(
      reloadedPanel,
      /^7 laporan · 35 transaksi\s+Terakhir disimpan \d{2}\/\d{2}\/\d{4}, \d{2}\.\d{2}$/,
    );
    assert.equal(await page.locator('.storage-action').isDisabled(), false);
    assert.equal(requests.length, afterReloadCount);
    await page.screenshot({ path: detailScreenshotPath, fullPage: true });

    /* ---------- 5. Hapus satu laporan: Batal, konfirmasi, hitung ulang, muat ulang ---------- */
    let bcaCard = cardByFile(page, 'laporan-bca-sintetis.pdf');
    await bcaCard.locator('.card-delete').click();
    const deleteDialog = page.locator('dialog.dialog-danger').filter({
      has: page.locator('#delete-report-title'),
    });
    await deleteDialog.waitFor({ state: 'visible' });
    assert.equal(
      normalize(await deleteDialog.locator('#delete-report-title').innerText()),
      'Hapus laporan ini?',
    );
    assert.match(
      normalize(await deleteDialog.locator('.dialog-subject').innerText()),
      /laporan-bca-sintetis\.pdf\s+BCA · Rekening Tahapan · 5 transaksi/,
    );
    assert.equal(await activeText(page), 'Batal');
    await page.keyboard.press('Escape');
    await deleteDialog.waitFor({ state: 'hidden' });
    assert.equal(await reloadedCards.count(), 7);
    assert.equal(await bcaCard.count(), 1);

    await bcaCard.locator('.card-delete').click();
    await deleteDialog.waitFor({ state: 'visible' });
    await deleteDialog.locator('.btn-danger').click();
    await waitForCards(page, 6);
    await deleteDialog.waitFor({ state: 'hidden' });
    assert.equal(await cardByFile(page, 'laporan-bca-sintetis.pdf').count(), 0);
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '6 berkas · 11 halaman',
    );
    const verifiedAfterDelete = normalize(
      await page.locator('.batch-summary .summary-bucket-ok').innerText(),
    );
    assert.match(verifiedAfterDelete, /3 berkas/);
    assert.match(verifiedAfterDelete, /20 transaksi/);
    assert.match(
      verifiedAfterDelete,
      /IDR.*14 transaksi.*Masuk Rp1\.115\.500,00.*Keluar Rp804\.100,00/,
    );
    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^6 laporan · 30 transaksi\s+Terakhir disimpan/,
    );
    assert.equal(
      normalize(await page.locator('#results-live').innerText()),
      'Laporan laporan-bca-sintetis.pdf dihapus. Tersisa 6 laporan tersimpan.',
    );
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'results-heading');

    await page.reload({ waitUntil: 'networkidle' });
    await openLaporanTab(page);
    await waitForCards(page, 6);
    assert.equal(await cardByFile(page, 'laporan-bca-sintetis.pdf').count(), 0);
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '6 berkas · 11 halaman',
    );
    const networkBaseline = requests.length;

    /* ---------- 6. Pilih ulang PDF asli: cocok, tidak cocok, gagal baca ---------- */
    const tahapanReloaded = cardByFile(page, 'tahapan-november-2026-sintetis.pdf');
    const page2Button = tahapanReloaded
      .locator('tbody tr')
      .nth(3)
      .locator('button[aria-label="Buka halaman 2 dari tahapan-november-2026-sintetis.pdf"]');
    assert.equal(await page2Button.count(), 1);
    await page2Button.click();
    const picker = page.locator('dialog.dialog-picker');
    await picker.waitFor({ state: 'visible' });
    assert.equal(
      normalize(await picker.locator('#picker-title').innerText()),
      'Pilih ulang PDF asli',
    );
    assert.match(
      normalize(await picker.locator('#picker-body').innerText()),
      /Halaman sumber tidak ikut tersimpan di browser ini\. Pilih kembali berkas tahapan-november-2026-sintetis\.pdf untuk membuka halaman 2\./,
    );
    assert.match(
      normalize(await picker.locator('.dialog-slot--picker').innerText()),
      /Berkas hanya dibaca di browser ini dan tidak diunggah\./,
    );
    assert.equal(await activeText(page), 'Batal');
    const pickerInput = picker.locator('input[type=file]');
    // Nama berkas berbeda, isi sama: tetap cocok karena kecocokan berbasis isi.
    await pickerInput.setInputFiles(path.join(workDir, 'nama-baru-tahapan.pdf'));
    const viewer = page.locator('dialog.dialog-viewer');
    await viewer.waitFor({ state: 'visible' });
    await picker.waitFor({ state: 'hidden' });
    assert.equal(
      normalize(await viewer.locator('#viewer-title').innerText()),
      'nama-baru-tahapan.pdf',
    );
    const viewerStatus = normalize(await viewer.locator('#viewer-status').innerText());
    assert.match(viewerStatus, /Berkas cocok/);
    assert.match(viewerStatus, /Halaman 2 dari 2/);
    await page.waitForFunction(
      () => {
        const canvas = document.querySelector('dialog.dialog-viewer canvas.viewer-canvas');
        if (!canvas || getComputedStyle(canvas).display === 'none') return false;
        if (canvas.width < 100 || canvas.height < 100) return false;
        const context = canvas.getContext('2d');
        if (!context) return false;
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let dark = 0;
        for (let index = 0; index < data.length; index += 4 * 97) {
          if (data[index] < 120 && data[index + 1] < 120 && data[index + 2] < 120) dark += 1;
        }
        return dark > 5;
      },
      null,
      { timeout: 30000 },
    );
    await viewer.locator('.dialog-actions .btn-ghost').click();
    await viewer.waitFor({ state: 'hidden' });
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
      'Buka halaman 2 dari tahapan-november-2026-sintetis.pdf',
    );
    assert.equal(requests.length, networkBaseline, 'Viewer halaman tidak boleh memuat jaringan.');
    dump = await readStoreDump(page);
    await assertNoPdfBytesInDump(page, dump);

    // Nama berkas sama, isi berbeda: harus ditolak sebagai tidak cocok.
    await page2Button.click();
    await picker.waitFor({ state: 'visible' });
    await pickerInput.setInputFiles(
      path.join(workDir, 'nama-sama', 'tahapan-november-2026-sintetis.pdf'),
    );
    await picker.locator('.dialog-error').waitFor({ state: 'visible' });
    assert.match(
      normalize(await picker.locator('.dialog-error').innerText()),
      /^Berkas tidak cocok\s+Isi berkas ini tidak sama dengan laporan yang tersimpan, jadi halaman sumbernya tidak dibuka\. Data tersimpan tidak berubah\.$/,
    );
    assert.equal(
      normalize(await picker.locator('.dialog-actions .btn-primary').innerText()),
      'Pilih berkas lain',
    );
    assert.equal(await viewer.isVisible(), false);

    // Berkas terkunci: gagal baca dengan pesan dari pembaca PDF.
    await pickerInput.setInputFiles(path.join(workDir, 'terkunci-sintetis.pdf'));
    await page.waitForFunction(
      () =>
        document.querySelector('dialog.dialog-picker .dialog-error strong')?.textContent?.trim() ===
        'Berkas tidak bisa dibaca',
      null,
      { timeout: 30000 },
    );
    assert.match(
      normalize(await picker.locator('.dialog-error').innerText()),
      /^Berkas tidak bisa dibaca\s+PDF terkunci dengan kata sandi\. Buka kuncinya lalu pilih ulang berkas\.$/,
    );
    await picker.locator('.dialog-actions .btn-ghost').click();
    await picker.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.result-card').count(), 6);
    assert.equal(requests.length, networkBaseline);

    /* ---------- 7. Impor ulang berkas identik: tanpa kartu kedua + catatan ---------- */
    await page
      .locator('#pdf-input')
      .setInputFiles(path.join(workDir, 'tahapan-november-2026-sintetis.pdf'));
    await page.waitForFunction(
      () =>
        document
          .querySelector('.card-hint-duplicate')
          ?.textContent?.includes('Berkas ini sudah pernah diimpor sebelumnya.') === true,
      null,
      { timeout: 30000 },
    );
    await waitForIdle(page);
    assert.equal(await page.locator('.result-card').count(), 6);
    assert.equal(
      normalize(await page.locator('.card-hint-duplicate').innerText()),
      'Berkas ini sudah pernah diimpor sebelumnya.',
    );
    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^6 laporan · 30 transaksi/,
    );
    assert.equal(requests.length, networkBaseline);

    /* ---------- 8. Kuota penuh: data lama utuh, tanpa Tersimpan palsu, retry otomatis & manual ---------- */
    await page.evaluate(() => {
      const proto = IDBObjectStore.prototype;
      const original = proto.put;
      window.__rekonOriginalPut = original;
      window.__rekonFailNextMeta = false;
      proto.put = function patched(value, key) {
        if (this.name === 'meta' && window.__rekonFailNextMeta) {
          window.__rekonFailNextMeta = false;
          throw new DOMException('Ruang penyimpanan penuh (simulasi).', 'QuotaExceededError');
        }
        return original.call(this, value, key);
      };
    });
    const beforeQuota = await readStoreDump(page);
    const savedBeforeQuota = beforeQuota.meta[0].lastSavedAt;
    await page.evaluate(() => {
      window.__rekonFailNextMeta = true;
    });
    await page.locator('#pdf-input').setInputFiles(path.join(workDir, 'tambahan-sintetis.pdf'));
    const quotaDialog = page.locator('dialog[role="alertdialog"]');
    await quotaDialog.waitFor({ state: 'visible', timeout: 30000 });
    assert.match(
      normalize(await quotaDialog.locator('#quota-title').innerText()),
      /Ruang penyimpanan browser penuh/,
    );
    const quotaBody = normalize(await quotaDialog.locator('#quota-body').innerText());
    assert.match(
      quotaBody,
      /Data yang sudah tersimpan sebelumnya tetap utuh dan tidak berubah\. Hasil yang baru belum tersimpan dan akan hilang bila halaman ditutup\./,
    );
    assert.match(quotaBody, /1 laporan belum tersimpan\./);
    assert.equal(await activeText(page), 'Mengerti');
    const quotaCard = cardByFile(page, 'tambahan-sintetis.pdf');
    assert.equal(await quotaCard.count(), 1);
    assert.equal(await quotaCard.getAttribute('data-save-state'), 'unsaved');
    assert.equal(normalize(await quotaCard.locator('.save-state').innerText()), 'Belum tersimpan');
    const duringQuotaPanel = normalize(await page.locator('.storage-counts').innerText());
    assert.match(duringQuotaPanel, /6 laporan · 30 transaksi/);
    assert.match(duringQuotaPanel, /1 laporan belum tersimpan/);
    assert.equal(await page.locator('.result-card').count(), 7);
    const midQuota = await readStoreDump(page);
    assert.equal(midQuota.reports.length, 6, 'Data lama harus utuh setelah kuota penuh.');
    assert.equal(midQuota.meta[0].lastSavedAt, savedBeforeQuota);

    // Tutup dengan Mengerti: chip tetap Belum tersimpan.
    await quotaDialog.locator('.dialog-actions .btn-ghost').click();
    await quotaDialog.waitFor({ state: 'hidden' });
    assert.equal(await quotaCard.getAttribute('data-save-state'), 'unsaved');
    assert.equal((await readStoreDump(page)).reports.length, 6);

    // Hapus satu laporan lama, ruang bebas, simpan ulang otomatis untuk laporan tertunda.
    const tanpaSaldoReloaded = cardByFile(page, 'tanpa-saldo-sintetis.pdf');
    await tanpaSaldoReloaded.locator('.card-delete').click();
    await deleteDialog.waitFor({ state: 'visible' });
    await deleteDialog.locator('.btn-danger').click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.result-card').length === 6 &&
        document.querySelector('.result-card[data-save-state="saved"] .card-hint')?.textContent !==
          null,
      null,
      { timeout: 30000 },
    );
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('.result-card')).some(
          (card) =>
            card.querySelector('h3')?.textContent === 'tambahan-sintetis.pdf' &&
            card.getAttribute('data-save-state') === 'saved',
        ),
      null,
      { timeout: 30000 },
    );
    await waitForIdle(page);
    assert.equal(await cardByFile(page, 'tanpa-saldo-sintetis.pdf').count(), 0);
    assert.equal(await quotaCard.getAttribute('data-save-state'), 'saved');
    assert.equal(normalize(await quotaCard.locator('.save-state').innerText()), 'Tersimpan');
    assert.equal(
      normalize(await page.locator('#results-live').innerText()),
      '1 laporan berhasil disimpan di browser ini.',
    );
    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^6 laporan · 33 transaksi\s+Terakhir disimpan/,
    );
    const afterAutoRetry = await readStoreDump(page);
    assert.equal(afterAutoRetry.reports.length, 6);
    assert.ok(afterAutoRetry.reports.some((report) => report.fileName === 'tambahan-sintetis.pdf'));

    // Retry manual lewat tombol "Coba simpan lagi" di alertdialog.
    await page.evaluate(() => {
      window.__rekonFailNextMeta = true;
    });
    await page
      .locator('#pdf-input')
      .setInputFiles(path.join(workDir, 'tambahan-kedua-sintetis.pdf'));
    await quotaDialog.waitFor({ state: 'visible', timeout: 30000 });
    const secondQuotaCard = cardByFile(page, 'tambahan-kedua-sintetis.pdf');
    assert.equal(await secondQuotaCard.getAttribute('data-save-state'), 'unsaved');
    assert.match(
      normalize(await quotaDialog.locator('#quota-body').innerText()),
      /1 laporan belum tersimpan\./,
    );
    await quotaDialog.locator('.dialog-actions .btn-primary').click();
    await quotaDialog.waitFor({ state: 'hidden', timeout: 30000 });
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('.result-card')).some(
          (card) =>
            card.querySelector('h3')?.textContent === 'tambahan-kedua-sintetis.pdf' &&
            card.getAttribute('data-save-state') === 'saved',
        ),
      null,
      { timeout: 30000 },
    );
    await waitForIdle(page);
    assert.equal(
      normalize(await page.locator('#results-live').innerText()),
      '1 laporan berhasil disimpan di browser ini.',
    );
    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^7 laporan · 39 transaksi\s+Terakhir disimpan/,
    );
    assert.equal((await readStoreDump(page)).reports.length, 7);
    await page.evaluate(() => {
      if (window.__rekonOriginalPut) IDBObjectStore.prototype.put = window.__rekonOriginalPut;
    });

    /* ---------- 9. Hapus semua data: wajib centang, kosongkan tampilan & IndexedDB, muat ulang ---------- */
    await page.locator('.storage-action').click();
    const deleteAllDialog = page.locator('dialog.dialog-danger').filter({
      has: page.locator('#delete-all-title'),
    });
    await deleteAllDialog.waitFor({ state: 'visible' });
    assert.equal(
      normalize(await deleteAllDialog.locator('#delete-all-title').innerText()),
      'Hapus semua data Rekon?',
    );
    const deleteAllBody = normalize(await deleteAllDialog.locator('#delete-all-body').innerText());
    assert.match(deleteAllBody, /7 laporan berisi 39 transaksi/);
    assert.match(deleteAllBody, /PDF asli di perangkat Anda tidak ikut terhapus\./);
    assert.equal(await activeText(page), 'Batal');
    const confirmDeleteAll = deleteAllDialog.locator('.dialog-actions .btn-danger');
    assert.equal(await confirmDeleteAll.isDisabled(), true);
    await deleteAllDialog.locator('.check').click();
    assert.equal(await confirmDeleteAll.isDisabled(), false);
    await confirmDeleteAll.click();
    await waitForCards(page, 0);
    await deleteAllDialog.waitFor({ state: 'hidden' });
    await waitForIdle(page);
    assert.equal(await page.locator('.page.page--has-data').count(), 0);
    assert.equal(await page.locator('.result-card').count(), 0);
    assert.match(normalize(await page.locator('.info-card').innerText()), /Mutasi terbaca/);
    assert.equal(
      normalize(await page.locator('.storage-counts').innerText()),
      'Belum ada data tersimpan. Hasil impor akan tersimpan otomatis di browser ini.',
    );
    assert.equal(await page.locator('.storage-action').isDisabled(), true);
    assert.equal(
      normalize(await page.locator('#results-live').innerText()),
      'Semua data Rekon sudah dihapus dari browser ini.',
    );
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'storage-title');
    const clearedDump = await readStoreDump(page);
    assert.deepEqual(clearedDump, { reports: [], rules: [], meta: [] });

    await page.reload({ waitUntil: 'networkidle' });
    await waitForIdle(page);
    assert.equal(await page.locator('.result-card').count(), 0);
    assert.equal(await page.locator('.page.page--has-data').count(), 0);
    assert.equal(
      normalize(await page.locator('.storage-counts').innerText()),
      'Belum ada data tersimpan. Hasil impor akan tersimpan otomatis di browser ini.',
    );
    assert.match(normalize(await page.locator('.info-card').innerText()), /Mutasi terbaca/);
    assert.deepEqual(await readStoreDump(page), { reports: [], rules: [], meta: [] });

    /* ---------- 10. Kesehatan keseluruhan ---------- */
    await page.locator('#pdf-input').setInputFiles(path.join(workDir, 'laporan-bca-sintetis.pdf'));
    await waitForCards(page, 1);
    await waitForIdle(page);
    assert.equal(await page.locator('.result-card').getAttribute('data-save-state'), 'saved');
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '1 berkas · 2 halaman',
    );
    const storageAfterReimport = await page.evaluate(async () => ({
      localStorage: localStorage.length,
      sessionStorage: sessionStorage.length,
      databases: (await indexedDB.databases()).map((entry) => entry.name),
      caches: typeof caches === 'undefined' ? 0 : (await caches.keys()).length,
    }));
    assert.deepEqual(storageAfterReimport, {
      localStorage: 0,
      sessionStorage: 0,
      databases: ['rekon'],
      caches: 0,
    });

    /* ---------- 11. Jenius dua varian: blok per (subrekening × mata uang), chip, validasi per blok ---------- */
    const networkBeforeJenius = requests.length;
    await page
      .locator('#pdf-input')
      .setInputFiles([
        path.join(workDir, 'jenius-format-lama-sintetis.pdf'),
        path.join(workDir, 'jenius-format-baru-sintetis.pdf'),
      ]);
    await waitForCards(page, 3);
    await waitForIdle(page);
    assert.equal(requests.length, networkBeforeJenius, 'Impor Jenius tidak boleh memicu jaringan.');
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '3 berkas · 10 halaman',
    );

    const jeniusOldCard = cardByFile(page, 'jenius-format-lama-sintetis.pdf');
    const jeniusNewCard = cardByFile(page, 'jenius-format-baru-sintetis.pdf');
    assert.equal(
      normalize(await jeniusOldCard.locator('.file-meta').innerText()),
      'Jenius · Rekening · Format lama · 3 subrekening · 2 mata uang · Periode November 2026 · 13 transaksi · 4 halaman',
    );
    assert.equal(
      normalize(await jeniusNewCard.locator('.file-meta').innerText()),
      'Jenius · Rekening · Format baru · 3 subrekening · 2 mata uang · Periode November 2026 · 13 transaksi · 4 halaman',
    );
    for (const card of [jeniusOldCard, jeniusNewCard]) {
      assert.equal(await card.getAttribute('data-verdict'), 'verified');
      assert.equal(await card.getAttribute('data-save-state'), 'saved');
      assert.equal(
        normalize(await card.locator('.card-hint').innerText()),
        'Halaman sumber bisa dibuka dengan memilih ulang PDF aslinya.',
      );
      assert.equal(
        normalize(await card.locator('.file-note').innerText()),
        '2 mata uang ditampilkan di blok terpisah dan tidak dijumlahkan.',
      );
      assert.deepEqual(await textList(card.locator('.statement-name')), [
        'Rekening Utama',
        'Saver',
        'e-Card',
        'Rekening Utama',
      ]);
      assert.deepEqual(await textList(card.locator('.currency-chip')), [
        'IDR',
        'IDR',
        'IDR',
        'USD',
      ]);
      assert.equal(await card.locator('.statement-block').count(), 4);
      assert.deepEqual(await textList(card.locator('.statement-block .validation')), [
        'Saldo cocok',
        'Saldo cocok',
        'Saldo cocok',
        'Saldo cocok',
      ]);
      assert.equal(await card.locator('.warnings').count(), 0);

      const balances = await textList(card.locator('.statement-block .balance-facts'));
      assert.equal(balances.length, 4);
      assert.match(balances[0] ?? '', /Rp12\.500\.000,00.*Rp9\.840\.000,00/i);
      assert.match(balances[1] ?? '', /Rp4\.000\.000,00.*Rp4\.250\.000,00/i);
      assert.match(balances[2] ?? '', /Rp750\.000,00.*Rp712\.500,00/i);
      assert.match(balances[3] ?? '', /USD 100,00.*USD 85,00/i);
      assert.doesNotMatch(balances[3] ?? '', /Rp/);

      const regions = await card.locator('.table-scroll').evaluateAll((elements) =>
        elements.map((element) => ({
          role: element.getAttribute('role'),
          label: element.getAttribute('aria-label'),
          tabIndex: element.getAttribute('tabindex'),
        })),
      );
      assert.deepEqual(regions, [
        { role: 'region', label: 'Tabel mutasi Rekening Utama IDR', tabIndex: '0' },
        { role: 'region', label: 'Tabel mutasi Saver IDR', tabIndex: '0' },
        { role: 'region', label: 'Tabel mutasi e-Card IDR', tabIndex: '0' },
        { role: 'region', label: 'Tabel mutasi Rekening Utama USD', tabIndex: '0' },
      ]);
      const fileName = normalize(await card.locator('h3').innerText());
      assert.deepEqual(await textList(card.locator('.statement-block caption')), [
        `Mutasi Rekening Utama (IDR) dari berkas ${fileName}`,
        `Mutasi Saver (IDR) dari berkas ${fileName}`,
        `Mutasi e-Card (IDR) dari berkas ${fileName}`,
        `Mutasi Rekening Utama (USD) dari berkas ${fileName}`,
      ]);

      const blocks = card.locator('.statement-block');
      assert.deepEqual(
        await Promise.all(
          [0, 1, 2, 3].map((index) => blocks.nth(index).locator('tbody tr').count()),
        ),
        [5, 2, 3, 3],
      );
      const utamaIdrText = normalize(await blocks.nth(0).innerText());
      assert.match(utamaIdrText, /TRANSFER KE SAVER SINTETIS LANJUTAN LINTAS HALAMAN/);
      assert.doesNotMatch(utamaIdrText, /USD/);
      assert.doesNotMatch(utamaIdrText, /SETORAN DARI REKENING UTAMA/);
      const crossPageRow = await rowCells(blocks.nth(0), 3);
      assert.match(crossPageRow[6] ?? '', /Halaman 1\s*Halaman 2$/);

      const utamaUsdText = normalize(await blocks.nth(3).innerText());
      assert.match(utamaUsdText, /USD 100,00/);
      assert.match(utamaUsdText, /USD 85,00/);
      assert.match(utamaUsdText, /-USD 25,00/);
      assert.match(utamaUsdText, /BIAYA LAYANAN USD/);
      assert.doesNotMatch(utamaUsdText, /Rp/);
      assert.doesNotMatch(utamaUsdText, /KOPI SINTETIS/);
      const saverText = normalize(await blocks.nth(1).innerText());
      assert.match(saverText, /SETORAN DARI REKENING UTAMA/);
      assert.doesNotMatch(saverText, /PEMBELIAN KOPI SINTETIS/);
      const eCardText = normalize(await blocks.nth(2).innerText());
      assert.match(eCardText, /PEMBELIAN KOPI SINTETIS/);
      assert.doesNotMatch(eCardText, /SETORAN DARI REKENING UTAMA/);
    }

    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^3 laporan · 31 transaksi\s+Terakhir disimpan/,
    );
    const verifiedJenius = normalize(
      await page.locator('.batch-summary .summary-bucket-ok').innerText(),
    );
    assert.match(verifiedJenius, /Terverifikasi/);
    assert.match(verifiedJenius, /3 berkas/);
    assert.match(verifiedJenius, /31 transaksi/);
    assert.match(
      verifiedJenius,
      /IDR.*25 transaksi.*Masuk Rp3\.525\.000,00.*Keluar Rp8\.095\.500,00/,
    );
    assert.match(verifiedJenius, /USD.*6 transaksi.*Masuk USD 60,00.*Keluar USD 90,00/);

    await page.screenshot({ path: jeniusScreenshotPath, fullPage: true });

    // Muat ulang: blok multi-subrekening tetap utuh setelah tersimpan di IndexedDB.
    await page.reload({ waitUntil: 'networkidle' });
    await waitForCards(page, 3);
    await waitForIdle(page);
    const networkAfterJeniusReload = requests.length;
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '3 berkas · 10 halaman',
    );
    const reloadedJeniusOld = cardByFile(page, 'jenius-format-lama-sintetis.pdf');
    const reloadedJeniusNew = cardByFile(page, 'jenius-format-baru-sintetis.pdf');
    assert.equal(
      normalize(await reloadedJeniusOld.locator('.file-meta').innerText()),
      'Jenius · Rekening · Format lama · 3 subrekening · 2 mata uang · Periode November 2026 · 13 transaksi · 4 halaman',
    );
    assert.equal(
      normalize(await reloadedJeniusNew.locator('.file-meta').innerText()),
      'Jenius · Rekening · Format baru · 3 subrekening · 2 mata uang · Periode November 2026 · 13 transaksi · 4 halaman',
    );
    assert.deepEqual(await textList(reloadedJeniusOld.locator('.statement-name')), [
      'Rekening Utama',
      'Saver',
      'e-Card',
      'Rekening Utama',
    ]);
    assert.deepEqual(await textList(reloadedJeniusNew.locator('.currency-chip')), [
      'IDR',
      'IDR',
      'IDR',
      'USD',
    ]);
    assert.equal(await reloadedJeniusNew.locator('.statement-block').count(), 4);
    assert.deepEqual(await textList(reloadedJeniusOld.locator('.statement-block .validation')), [
      'Saldo cocok',
      'Saldo cocok',
      'Saldo cocok',
      'Saldo cocok',
    ]);
    const reloadedDump = await readStoreDump(page);
    await assertNoPdfBytesInDump(page, reloadedDump);
    assert.equal(reloadedDump.reports.length, 3);
    const storedJenius = reloadedDump.reports.filter((report) =>
      report.fileName.startsWith('jenius-'),
    );
    assert.equal(storedJenius.length, 2);
    assert.ok(storedJenius.every((report) => report.result.statements.length === 4));
    assert.ok(
      storedJenius.every((report) =>
        report.result.statements.some((statement) => statement.account === 'e-Card'),
      ),
    );

    // Berkas Jenius dengan selisih saldo di blok Saver: hanya blok itu yang ditandai.
    await page
      .locator('#pdf-input')
      .setInputFiles(path.join(workDir, 'jenius-saver-selisih-sintetis.pdf'));
    await waitForCards(page, 4);
    await waitForIdle(page);
    const mismatchJenius = cardByFile(page, 'jenius-saver-selisih-sintetis.pdf');
    assert.equal(await mismatchJenius.getAttribute('data-verdict'), 'mismatch');
    assert.equal(await mismatchJenius.getAttribute('data-save-state'), 'saved');
    assert.equal(
      normalize(await mismatchJenius.locator('.status-badge').innerText()),
      'Perlu ditinjau',
    );
    assert.equal(
      normalize(await mismatchJenius.locator('.file-meta').innerText()),
      'Jenius · Rekening · Format lama · 3 subrekening · 2 mata uang · Periode November 2026 · 13 transaksi · 4 halaman',
    );
    assert.deepEqual(await textList(mismatchJenius.locator('.statement-block .validation')), [
      'Saldo cocok',
      'Saldo tidak cocok',
      'Saldo cocok',
      'Saldo cocok',
    ]);
    assert.equal(await mismatchJenius.locator('.warnings').count(), 1);
    const mismatchSaverBlock = mismatchJenius.locator('.statement-block').nth(1);
    assert.match(
      normalize(await mismatchSaverBlock.locator('.warnings').innerText()),
      /Rp4\.250\.000,00.*Rp4\.999\.000,00/,
    );
    assert.equal(
      await mismatchJenius.locator('.statement-block').nth(0).locator('.warnings').count(),
      0,
    );
    const mismatchUsdText = normalize(
      await mismatchJenius.locator('.statement-block').nth(3).innerText(),
    );
    assert.doesNotMatch(mismatchUsdText, /Rp4\.999\.000,00/);
    assert.match(mismatchUsdText, /Saldo cocok/);
    const mismatchJeniusSummary = normalize(
      await page.locator('.batch-summary .summary-bucket-danger').innerText(),
    );
    assert.match(mismatchJeniusSummary, /Selisih/);
    assert.match(mismatchJeniusSummary, /1 berkas/);
    assert.match(mismatchJeniusSummary, /13 transaksi/);
    assert.match(mismatchJeniusSummary, /Diharapkan Rp4\.250\.000,00/);
    assert.match(mismatchJeniusSummary, /Tercatat Rp4\.999\.000,00/);
    assert.match(mismatchJeniusSummary, /Selisih \+Rp749\.000,00/);
    const verifiedAfterJeniusMismatch = normalize(
      await page.locator('.batch-summary .summary-bucket-ok').innerText(),
    );
    assert.match(verifiedAfterJeniusMismatch, /3 berkas/);
    assert.match(verifiedAfterJeniusMismatch, /31 transaksi/);
    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^4 laporan · 44 transaksi\s+Terakhir disimpan/,
    );
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '4 berkas · 14 halaman',
    );
    assert.equal(
      requests.length,
      networkAfterJeniusReload,
      'Impor Jenius tidak boleh memicu permintaan jaringan.',
    );
    await assertNoPdfBytesInDump(page, await readStoreDump(page));

    /* ---------- 12. Jenius Kartu Kredit: metadata, 4 ubin, chip jenis, nominal asal + kurs, muat ulang ---------- */
    await page
      .locator('#pdf-input')
      .setInputFiles([
        path.join(workDir, 'jenius-cc-sintetis.pdf'),
        path.join(workDir, 'jenius-cc-rollover-sintetis.pdf'),
      ]);
    await waitForCards(page, 6);
    await waitForIdle(page);
    assert.equal(
      requests.length,
      networkAfterJeniusReload,
      'Impor Jenius CC tidak boleh memicu permintaan jaringan.',
    );
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '6 berkas · 18 halaman',
    );

    const ccCard = cardByFile(page, 'jenius-cc-sintetis.pdf');
    const ccRollover = cardByFile(page, 'jenius-cc-rollover-sintetis.pdf');
    assert.equal(
      normalize(await ccCard.locator('.file-meta').innerText()),
      'Jenius · Kartu Kredit · Format baru · Periode 26 Okt – 25 Nov 2026 · 5 transaksi · 2 halaman',
    );
    assert.equal(await ccCard.getAttribute('data-verdict'), 'verified');
    assert.equal(await ccCard.getAttribute('data-save-state'), 'saved');
    assert.equal(normalize(await ccCard.locator('.status-badge').innerText()), 'Terverifikasi');
    assert.equal(normalize(await ccCard.locator('.statement-name').innerText()), 'Kartu Kredit');
    assert.equal(normalize(await ccCard.locator('.card-tail').innerText()), '•••• 8842');
    assert.doesNotMatch(normalize(await ccCard.innerText()), /0000 0000|000000000000/);
    assert.equal(normalize(await ccCard.locator('.currency-chip').innerText()), 'IDR');
    assert.equal(normalize(await ccCard.locator('.validation').innerText()), 'Saldo cocok');
    assert.deepEqual(await textList(ccCard.locator('.statement-meta dt')), [
      'Tanggal cetak',
      'Jatuh tempo',
      'Periode tagihan',
    ]);
    assert.deepEqual(await textList(ccCard.locator('.statement-meta dd')), [
      '26/11/2026',
      '11/12/2026',
      '26 Okt – 25 Nov 2026',
    ]);
    assert.equal(await ccCard.locator('.card-breakdown .bd-tile').count(), 4);
    assert.deepEqual(await textList(ccCard.locator('.bd-label')), [
      'Pembelian',
      'Pelunasan',
      'Bunga',
      'Biaya',
    ]);
    assert.deepEqual(await textList(ccCard.locator('.bd-value')), [
      'Rp352.125,00',
      'Rp1.500.000,00',
      'Rp45.000,00',
      'Rp25.000,00',
    ]);
    assert.deepEqual(await textList(ccCard.locator('.bd-count')), [
      '2 transaksi',
      '1 transaksi',
      '1 transaksi',
      '1 transaksi',
    ]);
    for (const tone of ['purchase', 'repayment', 'interest', 'fee']) {
      assert.equal(await ccCard.locator(`.bd-tile-${tone}`).count(), 1);
    }
    const ccBalance = normalize(await ccCard.locator('.balance-facts').innerText());
    assert.match(ccBalance, /Rp1\.800\.000,00/);
    assert.match(ccBalance, /Rp722\.125,00/);
    assert.equal(await ccCard.locator('.warnings').count(), 0);

    const ccTable = ccCard.locator('table.ledger-table--card');
    assert.equal(await ccTable.count(), 1);
    assert.deepEqual(await textList(ccTable.locator('thead th')), [
      'Jenis',
      'Tanggal belanja',
      'Keterangan',
      'Nominal',
      'Saldo',
      'Sumber',
    ]);
    assert.deepEqual(await textList(ccCard.locator('.kind-chip')), [
      'Pembelian',
      'Pembelian',
      'Pelunasan',
      'Bunga',
      'Biaya',
    ]);
    assert.equal(await ccCard.locator('.kind-chip.kind-purchase').count(), 2);
    assert.equal(await ccCard.locator('.kind-chip.kind-repayment').count(), 1);
    assert.equal(await ccCard.locator('.kind-chip.kind-interest').count(), 1);
    assert.equal(await ccCard.locator('.kind-chip.kind-fee').count(), 1);
    assert.equal(await ccCard.locator('.nominal-credit').count(), 1);
    assert.equal(await ccCard.locator('.nominal-debit').count(), 4);
    assert.equal(await ccTable.locator('tbody tr').count(), 5);

    const ccRow0 = await rowCells(ccCard, 0);
    assert.equal(ccRow0[0], 'Pembelian');
    assert.match(ccRow0[1] ?? '', /^21\/11\/2026\s*Pembukuan 25\/11\/2026$/);
    assert.equal(ccRow0[2], 'LANGGANAN KONTEN DIGITAL CONTOH BULANAN');
    assert.equal(ccRow0[3], '-Rp149.000,00');
    assert.equal(ccRow0[4], 'Tidak tersedia');
    assert.match(ccRow0[5] ?? '', /jenius-cc-sintetis\.pdf\s*Halaman 1$/);
    const ccRow1 = await rowCells(ccCard, 1);
    assert.equal(ccRow1[0], 'Pembelian');
    assert.match(ccRow1[1] ?? '', /^23\/11\/2026\s*Pembukuan 25\/11\/2026$/);
    assert.match(ccRow1[3] ?? '', /^-Rp203\.125,00\s*Asal USD 12,50 · kurs Rp16\.250,00$/);
    assert.equal(ccRow1[4], 'Tidak tersedia');
    assert.match(ccRow1[5] ?? '', /Halaman 1\s*Halaman 2$/);
    const ccRow2 = await rowCells(ccCard, 2);
    assert.equal(ccRow2[0], 'Pelunasan');
    assert.equal(ccRow2[1], '05/11/2026');
    assert.equal(ccRow2[2], 'PEMBAYARAN TAGIHAN');
    assert.equal(ccRow2[3], '+Rp1.500.000,00');
    const ccRow3 = await rowCells(ccCard, 3);
    assert.equal(ccRow3[0], 'Bunga');
    assert.equal(ccRow3[3], '-Rp45.000,00');
    const ccRow4 = await rowCells(ccCard, 4);
    assert.equal(ccRow4[0], 'Biaya');
    assert.equal(ccRow4[3], '-Rp25.000,00');

    assert.equal(
      normalize(await ccRollover.locator('.file-meta').innerText()),
      'Jenius · Kartu Kredit · Format baru · Periode 26 Des 2025 – 25 Jan 2026 · 3 transaksi · 2 halaman',
    );
    assert.equal(await ccRollover.locator('table.ledger-table--card tbody tr').count(), 3);
    const rollRow0 = await rowCells(ccRollover, 0);
    assert.equal(rollRow0[0], 'Pembelian');
    assert.match(rollRow0[1] ?? '', /^28\/12\/2025\s*Pembukuan 29\/12\/2025$/);
    assert.equal(rollRow0[3], '-Rp250.000,00');
    assert.doesNotMatch(normalize(await ccRollover.innerText()), /28\/12\/2026/);
    const rollRow1 = await rowCells(ccRollover, 1);
    assert.match(rollRow1[1] ?? '', /^02\/01\/2026\s*Pembukuan 03\/01\/2026$/);
    const rollRow2 = await rowCells(ccRollover, 2);
    assert.equal(rollRow2[0], 'Pelunasan');
    assert.equal(rollRow2[1], '05/01/2026');
    assert.equal(rollRow2[3], '+Rp500.000,00');
    assert.equal(normalize(await ccRollover.locator('.validation').innerText()), 'Saldo cocok');
    assert.deepEqual(await textList(ccRollover.locator('.statement-meta dd')), [
      '26/01/2026',
      '11/02/2026',
      '26 Des 2025 – 25 Jan 2026',
    ]);

    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^6 laporan · 52 transaksi\s+Terakhir disimpan/,
    );
    const ccVerified = normalize(
      await page.locator('.batch-summary .summary-bucket-ok').innerText(),
    );
    assert.match(ccVerified, /5 berkas/);
    assert.match(ccVerified, /39 transaksi/);
    assert.match(ccVerified, /IDR.*33 transaksi.*Masuk Rp5\.525\.000,00.*Keluar Rp8\.867\.625,00/);
    assert.match(ccVerified, /USD.*6 transaksi.*Masuk USD 60,00.*Keluar USD 90,00/);

    // Muat ulang: metadata kartu, nominal asal + kurs, dan ubin tetap utuh dari IndexedDB.
    await page.reload({ waitUntil: 'networkidle' });
    await waitForCards(page, 6);
    await waitForIdle(page);
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '6 berkas · 18 halaman',
    );
    const ccCardReloaded = cardByFile(page, 'jenius-cc-sintetis.pdf');
    assert.equal(
      normalize(await ccCardReloaded.locator('.file-meta').innerText()),
      'Jenius · Kartu Kredit · Format baru · Periode 26 Okt – 25 Nov 2026 · 5 transaksi · 2 halaman',
    );
    assert.equal(normalize(await ccCardReloaded.locator('.card-tail').innerText()), '•••• 8842');
    assert.deepEqual(await textList(ccCardReloaded.locator('.statement-meta dd')), [
      '26/11/2026',
      '11/12/2026',
      '26 Okt – 25 Nov 2026',
    ]);
    assert.deepEqual(await textList(ccCardReloaded.locator('.bd-value')), [
      'Rp352.125,00',
      'Rp1.500.000,00',
      'Rp45.000,00',
      'Rp25.000,00',
    ]);
    assert.deepEqual(await textList(ccCardReloaded.locator('.kind-chip')), [
      'Pembelian',
      'Pembelian',
      'Pelunasan',
      'Bunga',
      'Biaya',
    ]);
    const ccReloadRow1 = await rowCells(ccCardReloaded, 1);
    assert.match(ccReloadRow1[3] ?? '', /^-Rp203\.125,00\s*Asal USD 12,50 · kurs Rp16\.250,00$/);
    assert.equal(await ccCardReloaded.locator('.warnings').count(), 0);
    const ccDump = await readStoreDump(page);
    await assertNoPdfBytesInDump(page, ccDump);
    assert.equal(ccDump.reports.length, 6);
    const storedCc = ccDump.reports.find((report) => report.fileName === 'jenius-cc-sintetis.pdf');
    assert.ok(storedCc);
    assert.equal(storedCc.result.statements[0].cardLast4, '8842');
    assert.ok(!JSON.stringify(ccDump).includes('0000 0000 0000 8842'));
    await page.screenshot({ path: ccScreenshotPath, fullPage: true });

    /* ---------- 13. GoPay: dua blok dompet, ID terpotong lintas baris/halaman, jam, metode, pill Top-up ---------- */
    const networkBeforeGoPay = requests.length;
    await page
      .locator('#pdf-input')
      .setInputFiles(path.join(workDir, 'gopay-desember-sintetis.pdf'));
    await waitForCards(page, 7);
    await waitForIdle(page);
    assert.equal(
      requests.length,
      networkBeforeGoPay,
      'Impor GoPay tidak boleh memicu permintaan jaringan.',
    );
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '7 berkas · 21 halaman',
    );

    const gopayCard = cardByFile(page, 'gopay-desember-sintetis.pdf');
    assert.equal(
      normalize(await gopayCard.locator('.file-meta').innerText()),
      'GoPay · Dompet Digital · 2 dompet · Periode Desember 2026 · 10 transaksi · 3 halaman',
    );
    assert.equal(await gopayCard.getAttribute('data-verdict'), 'verified');
    assert.equal(await gopayCard.getAttribute('data-save-state'), 'saved');
    assert.equal(normalize(await gopayCard.locator('.status-badge').innerText()), 'Terverifikasi');
    assert.deepEqual(await textList(gopayCard.locator('.statement-name')), [
      'GoPay Saldo',
      'GoPay Tabungan',
    ]);
    assert.deepEqual(await textList(gopayCard.locator('.currency-chip')), ['IDR', 'IDR']);
    assert.deepEqual(await textList(gopayCard.locator('.statement-block .validation')), [
      'Saldo cocok',
      'Saldo cocok',
    ]);
    assert.equal(await gopayCard.locator('.warnings').count(), 0);
    assert.equal(await gopayCard.locator('.card-tail').count(), 0);
    assert.equal(await gopayCard.locator('.card-breakdown').count(), 0);
    assert.equal(await gopayCard.locator('table.ledger-table--card').count(), 0);
    const gopayBalances = await textList(gopayCard.locator('.statement-block .balance-facts'));
    assert.equal(gopayBalances.length, 2);
    assert.match(gopayBalances[0] ?? '', /Rp150\.000,00.*Rp199\.200,00/i);
    assert.match(gopayBalances[1] ?? '', /Rp500\.000,00.*Rp551\.600,00/i);
    const gopayRegions = await gopayCard
      .locator('.table-scroll')
      .evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label')));
    assert.deepEqual(gopayRegions, [
      'Tabel mutasi GoPay Saldo IDR',
      'Tabel mutasi GoPay Tabungan IDR',
    ]);
    assert.deepEqual(await textList(gopayCard.locator('caption')), [
      'Mutasi GoPay Saldo (IDR) dari berkas gopay-desember-sintetis.pdf',
      'Mutasi GoPay Tabungan (IDR) dari berkas gopay-desember-sintetis.pdf',
    ]);

    assert.deepEqual(await textList(gopayCard.locator('.entry-tag-topup')), ['Top-up', 'Top-up']);
    assert.equal(await gopayCard.locator('.entry-tag-payment').count(), 4);
    assert.equal(await gopayCard.locator('.entry-tag-interest').count(), 2);
    assert.equal(await gopayCard.locator('.entry-tag-tax').count(), 2);
    assert.deepEqual(await textList(gopayCard.locator('.time-sub')), [
      '09:15',
      '21:40',
      '12:05',
      '08:30',
      '10:00',
      '10:05',
      '08:00',
      '19:20',
      '23:59:59',
      '23:59:59',
    ]);
    assert.deepEqual(await textList(gopayCard.locator('.method-tag')), [
      'QRIS',
      'GoPay Saldo',
      'GoPay Later',
      'QRIS',
      'GoPay Saldo',
      'GoPay Saldo',
      'GoPay Saldo',
      'GoPay Tabungan',
      'GoPay Tabungan',
      'GoPay Tabungan',
    ]);
    assert.deepEqual(await textList(gopayCard.locator('.id-sub')), [
      'ID GP-20261202-0001',
      'ID GP-20261205-0002',
      'ID GP-20261207-0003',
      'ID GP-20261210-0004',
      'ID GP-20261220-0005',
      'ID GP-20261220-0006',
      'ID GT-20261201-0001',
      'ID GT-20261215-0002',
      'ID GT-20261231-0003',
      'ID GT-20261231-0004',
    ]);
    const gopayText = normalize(await gopayCard.innerText());
    assert.ok(!gopayText.includes('GP-20261205-00 02'));
    assert.ok(!gopayText.includes('GP-20261207-00 03'));

    const gopayRow0 = await rowCells(gopayCard, 0);
    assert.match(gopayRow0[0] ?? '', /^02\/12\/2026\s*09:15$/);
    assert.match(
      gopayRow0[1] ?? '',
      /Pembayaran PEMBAYARAN QRIS KEDAI SINTETIS\s*QRIS\s*ID GP-20261202-0001/,
    );
    assert.equal(gopayRow0[2], 'Rp32.000,00');
    assert.equal(gopayRow0[3], '—');
    assert.equal(gopayRow0[4], '-Rp32.000,00');
    assert.equal(gopayRow0[5], 'Tidak tersedia');
    const gopayRow1 = await rowCells(gopayCard, 1);
    assert.match(gopayRow1[0] ?? '', /^05\/12\/2026\s*21:40$/);
    assert.match(
      gopayRow1[1] ?? '',
      /Top-up TOP UP DARI BANK SINTETIS\s*GoPay Saldo\s*ID GP-20261205-0002/,
    );
    assert.equal(gopayRow1[3], 'Rp250.000,00');
    assert.equal(gopayRow1[4], '+Rp250.000,00');
    const gopayRow2 = await rowCells(gopayCard, 2);
    assert.match(gopayRow2[0] ?? '', /^07\/12\/2026\s*12:05$/);
    assert.match(
      gopayRow2[1] ?? '',
      /Pembayaran PEMBAYARAN GOPAY LATER SINTETIS\s*GoPay Later\s*ID GP-20261207-0003/,
    );
    assert.equal(gopayRow2[4], '-Rp125.000,00');
    assert.match(gopayRow2[6] ?? '', /gopay-desember-sintetis\.pdf\s*Halaman 1\s*Halaman 2$/);
    const gopayRow5 = await rowCells(gopayCard, 5);
    assert.match(gopayRow5[1] ?? '', /^Pajak PAJAK BUNGA GOPAY SINTETIS/);
    assert.equal(gopayRow5[4], '-Rp300,00');
    const gopayRow9 = await rowCells(gopayCard, 9);
    assert.match(gopayRow9[0] ?? '', /^31\/12\/2026\s*23:59:59$/);
    assert.match(gopayRow9[1] ?? '', /^Pajak PAJAK BUNGA TABUNGAN SINTETIS/);
    assert.match(gopayRow9[1] ?? '', /GoPay Tabungan\s*ID GT-20261231-0004/);
    assert.equal(gopayRow9[4], '-Rp400,00');

    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^7 laporan · 62 transaksi\s+Terakhir disimpan/,
    );
    const gopayVerified = normalize(
      await page.locator('.batch-summary .summary-bucket-ok').innerText(),
    );
    assert.match(gopayVerified, /6 berkas/);
    assert.match(gopayVerified, /49 transaksi/);
    assert.match(
      gopayVerified,
      /IDR.*43 transaksi.*Masuk Rp5\.878\.500,00.*Keluar Rp9\.120\.325,00/,
    );
    assert.match(gopayVerified, /USD.*6 transaksi.*Masuk USD 60,00.*Keluar USD 90,00/);

    // Muat ulang: blok dompet, ID hasil pemulihan, jam, metode, dan halaman sumber tetap utuh.
    await page.reload({ waitUntil: 'networkidle' });
    await waitForCards(page, 7);
    await waitForIdle(page);
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '7 berkas · 21 halaman',
    );
    const gopayReloaded = cardByFile(page, 'gopay-desember-sintetis.pdf');
    assert.equal(
      normalize(await gopayReloaded.locator('.file-meta').innerText()),
      'GoPay · Dompet Digital · 2 dompet · Periode Desember 2026 · 10 transaksi · 3 halaman',
    );
    assert.deepEqual(await textList(gopayReloaded.locator('.statement-name')), [
      'GoPay Saldo',
      'GoPay Tabungan',
    ]);
    assert.deepEqual(await textList(gopayReloaded.locator('.entry-tag-topup')), [
      'Top-up',
      'Top-up',
    ]);
    assert.equal(await gopayReloaded.locator('.time-sub').count(), 10);
    assert.equal(await gopayReloaded.locator('.id-sub').count(), 10);
    const gopayReloadRow2 = await rowCells(gopayReloaded, 2);
    assert.match(gopayReloadRow2[1] ?? '', /GoPay Later\s*ID GP-20261207-0003/);
    assert.match(gopayReloadRow2[6] ?? '', /gopay-desember-sintetis\.pdf\s*Halaman 1\s*Halaman 2$/);
    const gopayDump = await readStoreDump(page);
    await assertNoPdfBytesInDump(page, gopayDump);
    assert.equal(gopayDump.reports.length, 7);
    const storedGoPay = gopayDump.reports.find(
      (report) => report.fileName === 'gopay-desember-sintetis.pdf',
    );
    assert.ok(storedGoPay);
    assert.equal(storedGoPay.result.statements.length, 2);
    assert.equal(storedGoPay.result.statements[0].account, 'GoPay Saldo');
    assert.equal(storedGoPay.result.statements[0].rows[1].externalId, 'GP-20261205-0002');
    assert.deepEqual(storedGoPay.result.statements[0].rows[2].pages, [1, 2]);
    assert.equal(storedGoPay.result.statements[0].rows[2].externalId, 'GP-20261207-0003');
    assert.equal(storedGoPay.result.statements[0].rows[5].entryType, 'tax');
    await page.screenshot({ path: gopayScreenshotPath, fullPage: true });

    /* ---------- 14. Gojek: perkiraan pesanan terpisah, tanpa alamat, AM/PM, hapus, muat ulang ---------- */
    const gojekAddresses = [
      'Jl. Contoh Sintetis',
      'Jl. Tujuan Sintetis',
      'Jl. Pengantaran Sintetis',
      'Blok Alamat Sintetis',
      'Alamat Jemput',
      'Alamat Tujuan',
    ];
    const networkBeforeGojek = requests.length;
    await page
      .locator('#pdf-input')
      .setInputFiles(path.join(workDir, 'riwayat-pesanan-gojek-sintetis.pdf'));
    await page.waitForFunction(
      () => document.querySelectorAll('.estimate-card').length === 1,
      null,
      {
        timeout: 45000,
      },
    );
    await waitForIdle(page);
    assert.equal(
      requests.length,
      networkBeforeGojek,
      'Impor Gojek tidak boleh memicu permintaan jaringan.',
    );
    assert.equal(await page.locator('.result-card').count(), 7);
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '7 berkas · 21 halaman',
    );

    const estimatesSection = page.locator('.estimates-section');
    await estimatesSection.waitFor({ state: 'visible' });
    assert.deepEqual(await textList(estimatesSection.locator('.estimates-head .eyebrow')), [
      'Di luar total terverifikasi',
    ]);
    assert.match(normalize(await estimatesSection.innerText()), /Perkiraan pesanan Gojek/);
    assert.match(
      normalize(await estimatesSection.innerText()),
      /Pesanan dari riwayat Gojek yang belum punya bukti pembayaran yang cocok di laporan bank atau dompet\. Nominal di sini tidak dihitung ke total terverifikasi\./,
    );
    assert.equal(
      normalize(await estimatesSection.locator('.badge-estimate').innerText()),
      '≈ Perkiraan',
    );
    assert.equal(
      normalize(await estimatesSection.locator('.estimates-count').innerText()),
      '5 pesanan · 1 laporan',
    );
    assert.deepEqual(await textList(estimatesSection.locator('.estimates-total')), [
      'Jumlah perkiraan Rp194.500,00 (di luar total terverifikasi)',
    ]);
    assert.equal(
      normalize(await estimatesSection.locator('.estimate-privacy').innerText()),
      'Alamat jemput dan tujuan tidak disimpan maupun ditampilkan.',
    );

    const estimateCard = estimatesSection.locator('.estimate-card');
    assert.equal(estimateCard ? await estimateCard.count() : 0, 1);
    assert.equal(
      normalize(await estimateCard.locator('h3').innerText()),
      'riwayat-pesanan-gojek-sintetis.pdf',
    );
    assert.equal(
      normalize(await estimateCard.locator('.file-meta').innerText()),
      'Gojek · Riwayat pesanan · 5 pesanan · 2 halaman',
    );
    assert.equal(normalize(await estimateCard.locator('.save-state').innerText()), 'Tersimpan');
    assert.equal(await estimateCard.locator('.status-badge').count(), 0);
    assert.equal(await estimateCard.locator('.statement-block').count(), 0);
    assert.equal(await estimateCard.locator('.validation').count(), 0);
    assert.equal(await estimateCard.locator('.warnings').count(), 0);
    assert.deepEqual(await textList(estimateCard.locator('caption')), [
      'Perkiraan pesanan Gojek dari berkas riwayat-pesanan-gojek-sintetis.pdf, tidak dihitung ke total terverifikasi',
    ]);
    assert.deepEqual(await textList(estimateCard.locator('thead th')), [
      'Waktu',
      'Layanan',
      'Metode',
      'No. pesanan',
      'Total',
    ]);
    const estimateRegion = estimateCard.locator('.table-scroll');
    assert.equal(await estimateRegion.getAttribute('role'), 'region');
    assert.equal(
      await estimateRegion.getAttribute('aria-label'),
      'Tabel perkiraan pesanan Gojek dari riwayat-pesanan-gojek-sintetis.pdf',
    );
    assert.equal(await estimateRegion.getAttribute('tabindex'), '0');
    assert.equal(await estimateCard.locator('tbody tr').count(), 5);
    assert.deepEqual(await textList(estimateCard.locator('.estimate-time')), [
      '21/12/2026 · 7:42 AM',
      '21/12/2026 · 12:15 PM',
      '20/12/2026 · 8:05 PM',
      '05/12/2026 · 12:05 AM',
      '06/12/2026 · 12:10 PM',
    ]);
    assert.deepEqual(await textList(estimateCard.locator('.estimate-service')), [
      'GoRide',
      'GoFood',
      'GoSend',
      'GoCar',
      'GoRide',
    ]);
    assert.deepEqual(await textList(estimateCard.locator('.estimate-method')), [
      'GoPay',
      'GoPay',
      'Tunai',
      'Kartu Kredit',
      'GoPay',
    ]);
    assert.deepEqual(await textList(estimateCard.locator('.estimate-order')), [
      'ORD-20261221-0042',
      'ORD-20261221-0057',
      'ORD-20261220-0031',
      'ORD-20261205-0088',
      'ORD-20261206-0091',
    ]);
    assert.deepEqual(await textList(estimateCard.locator('.estimate-total')), [
      'Rp32.000,00',
      'Rp78.500,00',
      'Rp21.000,00',
      'Rp45.000,00',
      'Rp18.000,00',
    ]);

    const estimateStyle = await estimateCard.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        borderTopStyle: style.borderTopStyle,
        boxShadow: style.boxShadow,
        backgroundColor: style.backgroundColor,
      };
    });
    assert.equal(estimateStyle.borderTopStyle, 'dashed');
    assert.equal(estimateStyle.boxShadow, 'none');
    assert.equal(estimateStyle.backgroundColor, 'rgb(236, 230, 216)');
    const estimateTotalColor = await estimateCard
      .locator('.estimate-total')
      .first()
      .evaluate((element) => getComputedStyle(element).color);
    assert.equal(estimateTotalColor, 'rgb(27, 41, 36)');

    const gojekVisibleText = normalize(await page.locator('body').innerText());
    for (const address of gojekAddresses) {
      assert.ok(
        !gojekVisibleText.includes(address),
        `Alamat tidak boleh tampil di DOM: ${address}`,
      );
    }
    const verifiedWithGojek = normalize(
      await page.locator('.batch-summary .summary-bucket-ok').innerText(),
    );
    assert.match(verifiedWithGojek, /^Terverifikasi\s+6 berkas\s+49 transaksi/);
    assert.doesNotMatch(verifiedWithGojek, /194\.500/);
    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^8 laporan · 67 transaksi\s+Terakhir disimpan/,
    );
    assert.equal(await cardByFile(page, 'gopay-desember-sintetis.pdf').count(), 1);

    const dumpWithGojek = await readStoreDump(page);
    await assertNoPdfBytesInDump(page, dumpWithGojek);
    assert.equal(dumpWithGojek.reports.length, 8);
    const storedGojek = dumpWithGojek.reports.find(
      (report) => report.fileName === 'riwayat-pesanan-gojek-sintetis.pdf',
    );
    assert.ok(storedGojek);
    assert.equal(storedGojek.result.statements[0].kind, 'estimate');
    assert.equal(storedGojek.result.statements[0].rows.length, 5);
    assert.equal(storedGojek.result.statements[0].rows[2].externalId, 'ORD-20261220-0031');
    assert.deepEqual(storedGojek.result.statements[0].rows[2].pages, [1, 2]);
    assert.equal(storedGojek.result.statements[0].rows[2].time, '20:05');
    assert.equal(storedGojek.result.statements[0].rows[2].service, 'GoSend');
    assert.equal(storedGojek.result.statements[0].rows[2].paymentMethod, 'Tunai');
    const dumpGojekText = JSON.stringify(dumpWithGojek);
    for (const address of gojekAddresses) {
      assert.ok(!dumpGojekText.includes(address), `Alamat tidak boleh tersimpan: ${address}`);
    }

    // Muat ulang: kartu perkiraan, total terpisah, dan data tanpa alamat tetap utuh.
    await page.reload({ waitUntil: 'networkidle' });
    await waitForCards(page, 7);
    await page.waitForFunction(
      () => document.querySelectorAll('.estimate-card').length === 1,
      null,
      {
        timeout: 45000,
      },
    );
    await waitForIdle(page);
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '7 berkas · 21 halaman',
    );
    assert.match(
      normalize(await page.locator('.batch-summary .summary-bucket-ok').innerText()),
      /^Terverifikasi\s+6 berkas\s+49 transaksi/,
    );
    assert.deepEqual(await textList(page.locator('.estimates-total')), [
      'Jumlah perkiraan Rp194.500,00 (di luar total terverifikasi)',
    ]);
    const reloadedEstimate = page.locator('.estimate-card');
    assert.equal(
      normalize(await reloadedEstimate.locator('.file-meta').innerText()),
      'Gojek · Riwayat pesanan · 5 pesanan · 2 halaman',
    );
    assert.deepEqual(await textList(reloadedEstimate.locator('.estimate-time')), [
      '21/12/2026 · 7:42 AM',
      '21/12/2026 · 12:15 PM',
      '20/12/2026 · 8:05 PM',
      '05/12/2026 · 12:05 AM',
      '06/12/2026 · 12:10 PM',
    ]);
    const reloadedGojekText = normalize(await page.locator('body').innerText());
    for (const address of gojekAddresses) {
      assert.ok(!reloadedGojekText.includes(address));
    }
    await page.screenshot({ path: gojekScreenshotPath, fullPage: true });

    // Hapus kartu perkiraan: Batal dulu, lalu konfirmasi; total terverifikasi tidak berubah.
    const estimateDeleteDialog = page.locator('dialog.dialog-danger').filter({
      has: page.locator('#delete-report-title'),
    });
    await reloadedEstimate.locator('.card-delete').click();
    await estimateDeleteDialog.waitFor({ state: 'visible' });
    assert.equal(
      normalize(await estimateDeleteDialog.locator('#delete-report-title').innerText()),
      'Hapus laporan ini?',
    );
    assert.match(
      normalize(await estimateDeleteDialog.locator('.dialog-subject').innerText()),
      /riwayat-pesanan-gojek-sintetis\.pdf\s+Gojek · Riwayat pesanan · 5 pesanan/,
    );
    await estimateDeleteDialog.locator('.btn-ghost').click();
    await estimateDeleteDialog.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.estimate-card').count(), 1);

    await page.locator('.estimate-card .card-delete').click();
    await estimateDeleteDialog.waitFor({ state: 'visible' });
    await estimateDeleteDialog.locator('.btn-danger').click();
    await page.waitForFunction(
      () => document.querySelectorAll('.estimate-card').length === 0,
      null,
      {
        timeout: 30000,
      },
    );
    await estimateDeleteDialog.waitFor({ state: 'hidden' });
    await waitForIdle(page);
    assert.equal(await page.locator('.estimates-section').count(), 0);
    assert.equal(await page.locator('.result-card').count(), 7);
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '7 berkas · 21 halaman',
    );
    assert.match(
      normalize(await page.locator('.batch-summary .summary-bucket-ok').innerText()),
      /^Terverifikasi\s+6 berkas\s+49 transaksi/,
    );
    assert.match(
      normalize(await page.locator('.storage-counts').innerText()),
      /^7 laporan · 62 transaksi\s+Terakhir disimpan/,
    );
    assert.equal(
      normalize(await page.locator('#results-live').innerText()),
      'Laporan riwayat-pesanan-gojek-sintetis.pdf dihapus. Tersisa 7 laporan tersimpan.',
    );
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'results-heading');
    await page.reload({ waitUntil: 'networkidle' });
    await waitForCards(page, 7);
    await waitForIdle(page);
    assert.equal(await page.locator('.estimate-card').count(), 0);
    assert.equal(await page.locator('.estimates-section').count(), 0);
    assert.equal((await readStoreDump(page)).reports.length, 7);
    const networkBeforeAnalysisFlow = requests.length;

    /* ---------- Peta aliran dana (#14): jalur, keyboard, drawer bukti ---------- */
    await page.locator('a[href="#/peta"]').click();
    await page.waitForSelector('#peta-heading');
    await page.waitForSelector('.flow-link');
    const flowLinkCount = await page.locator('.flow-link').count();
    assert.ok(flowLinkCount > 0, 'Peta aliran dana harus menampilkan jalur.');
    assert.equal(await page.locator('.flow-list-row').count(), flowLinkCount);
    await page.locator('.flow-link').first().focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.flow-drawer');
    assert.match(normalize(await page.locator('.flow-drawer').innerText()), /BUKTI SUMBER JALUR/);
    assert.ok(
      (await page.locator('.flow-drawer button.source-page-btn').count()) > 0,
      'Drawer harus menyediakan tombol halaman bukti.',
    );
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.flow-drawer') === null, null, {
      timeout: 10000,
    });

    /* ---------- 16. Analisis & koreksi setelah aset siap: tanpa jaringan, tanpa pelanggaran CSP ---------- */
    await page.locator('.app-nav a[href="#/ringkasan"]').click();
    await page.waitForSelector('#home-heading');
    await page.waitForSelector('.home-net-value');
    assert.match(normalize(await page.locator('.home-net-value').innerText()), /^[+-]?Rp/);
    assert.match(normalize(await page.locator('.home-cash-in').innerText()), /^Rp/);
    assert.match(normalize(await page.locator('.home-cash-out').innerText()), /^Rp/);
    assert.ok(await page.locator('.sy-untracked').isVisible());
    assert.ok(await page.locator('.home-spending-total').isVisible());
    assert.ok(await page.locator('.sy-content .sy-catlist').isVisible());
    assert.ok(await page.locator('[data-provisional="true"]').isVisible());
    const mainProvisionalText = normalize(
      await page.locator('[data-provisional="true"]').innerText(),
    );
    assert.match(mainProvisionalText, /Provisional totals/i);
    assert.match(mainProvisionalText, /Some figures may still change/);
    assert.equal(
      await page
        .locator('[data-provisional="true"] a')
        .filter({ hasText: 'View source reports' })
        .getAttribute('href'),
      '#/laporan',
    );
    const homePeriod = page.locator('#home-period');
    const homePeriodValue = await homePeriod.inputValue();
    const homePeriodOptions = await homePeriod.locator('option').evaluateAll((options) =>
      options.map((option) => ({
        value: option.value,
        label: option.textContent?.trim() ?? '',
      })),
    );
    assert.ok(homePeriodOptions.length >= 1, 'Home harus menampilkan pilihan periode.');
    const otherPeriod = homePeriodOptions.find((option) => option.value !== homePeriodValue);
    if (otherPeriod) {
      await homePeriod.selectOption(otherPeriod.value);
      await page.waitForFunction(
        (label) =>
          document.querySelector('.home-period-label')?.textContent?.trim() === label.toUpperCase(),
        otherPeriod.label,
        { timeout: 10000 },
      );
      await homePeriod.selectOption(homePeriodValue);
      await page.waitForFunction(
        (label) =>
          document.querySelector('.home-period-label')?.textContent?.trim() === label.toUpperCase(),
        homePeriodOptions.find((option) => option.value === homePeriodValue)?.label ?? '',
        { timeout: 10000 },
      );
    }
    if (await homePeriod.locator('option[value="2026-11"]').count()) {
      await homePeriod.selectOption('2026-11');
      await page.waitForFunction(
        () => document.querySelector('.home-period-label')?.textContent?.trim() === 'NOVEMBER 2026',
        null,
        { timeout: 10000 },
      );
      const novemberProvisional = page.locator('[data-provisional="true"]');
      assert.match(
        normalize(await novemberProvisional.innerText()),
        /possible duplicates still need review/i,
      );
      const reviewAction = novemberProvisional.locator('a[href="#/tinjauan"]');
      assert.equal(normalize(await reviewAction.innerText()), 'Open Review');
      await reviewAction.click();
      await page.waitForSelector('#tinjauan-heading');
      await page.locator('.app-nav a[href="#/ringkasan"]').click();
      await page.waitForSelector('#home-heading');
      await page.waitForSelector('.home-net-value');
      await homePeriod.selectOption(homePeriodValue);
      await page.waitForFunction(
        (label) =>
          document.querySelector('.home-period-label')?.textContent?.trim() === label.toUpperCase(),
        homePeriodOptions.find((option) => option.value === homePeriodValue)?.label ?? '',
        { timeout: 10000 },
      );
    }
    const homeVisuals = await page.evaluate(() => {
      const root = document.querySelector('.home-shell');
      const issues = [];
      if (!root) return ['missing home shell'];
      if (getComputedStyle(document.body).backgroundImage !== 'none') issues.push('body gradient');
      for (const element of [root, ...root.querySelectorAll('*')]) {
        for (const pseudo of [null, '::before', '::after']) {
          const style = getComputedStyle(element, pseudo);
          if (
            /gradient\(/i.test(style.backgroundImage) ||
            /gradient\(/i.test(style.borderImageSource) ||
            /gradient\(/i.test(style.maskImage ?? '')
          ) {
            issues.push(`${element.className || element.tagName} ${pseudo ?? ''} gradient`);
          }
        }
      }
      if (root.querySelector('linearGradient, radialGradient, conicGradient')) {
        issues.push('SVG gradient');
      }
      return issues;
    });
    assert.deepEqual(homeVisuals, [], 'Home tidak boleh memakai gradient.');
    assert.equal(
      requests.length,
      networkBeforeAnalysisFlow,
      'Home tidak boleh memicu permintaan jaringan tambahan.',
    );
    assert.deepEqual(cspViolations, [], 'Home tidak boleh melanggar CSP.');

    // Keputusan tinjauan: buka Review, lalu gabungkan duplikat.
    await page.locator('.sy-inbox-btn').click();
    await page.waitForSelector('#tinjauan-heading');
    const duplicateCard = page
      .locator('.review-card')
      .filter({ has: page.locator('button', { hasText: 'Gabungkan' }) })
      .first();
    await duplicateCard.waitFor({ state: 'visible' });
    await duplicateCard.locator('.review-primary').click();
    await page.waitForFunction(
      () =>
        document.querySelector('#results-live')?.textContent?.trim() ===
        'Transaksi digabungkan. Semua bukti sumber tersedia.',
      null,
      { timeout: 15000 },
    );
    await page.waitForFunction(
      () => document.querySelector('#review-tab-resolved')?.textContent?.includes('(1)') === true,
      null,
      { timeout: 15000 },
    );
    await page.locator('#review-tab-resolved').click();
    await page.waitForSelector('.resolved-item');
    const resolvedReviewText = normalize(await page.locator('.resolved-item').first().innerText());
    assert.match(resolvedReviewText, /Duplikat/);
    assert.match(resolvedReviewText, /Transaksi digabungkan\. Semua bukti sumber tersedia\./);

    // Koreksi Kategori dan Penanda proyek pada transaksi yang sama.
    await page.locator('.app-nav a[href="#/transaksi"]').click();
    await page.waitForSelector('#transaksi-heading');
    const correctedRow = page
      .locator('tr.tx-row')
      .filter({ has: page.locator('.category-trigger') })
      .first();
    await correctedRow.waitFor({ state: 'visible' });
    await correctedRow.locator('.category-trigger').click();
    const categoryDialog = page.locator('dialog.category-dialog');
    await categoryDialog.waitFor({ state: 'visible' });
    await categoryDialog.locator('input[name="category-choice"][value="hiburan"]').check();
    await categoryDialog.locator('.btn-primary').click();
    await categoryDialog.waitFor({ state: 'hidden', timeout: 15000 });
    assert.match(normalize(await correctedRow.locator('.category-trigger').innerText()), /Hiburan/);
    assert.match(
      normalize(await correctedRow.locator('.category-source').innerText()),
      /Sumber kategori: Koreksi transaksi/,
    );
    assert.equal(
      normalize(await page.locator('#results-live').innerText()),
      'Kategori untuk transaksi ini disimpan.',
    );

    await correctedRow.locator('.project-trigger').click();
    const tagDialog = page.locator('dialog.project-tag-dialog');
    await tagDialog.waitFor({ state: 'visible' });
    await tagDialog.locator('#new-project-tag').fill('Proyek Sintetis Browser');
    await tagDialog.locator('.btn-primary').click();
    await tagDialog.waitFor({ state: 'hidden', timeout: 15000 });
    assert.match(
      normalize(await correctedRow.locator('.project-trigger').innerText()),
      /Proyek Sintetis Browser/,
    );
    assert.equal(
      normalize(await page.locator('#results-live').innerText()),
      'Penanda proyek "Proyek Sintetis Browser" disimpan untuk transaksi ini.',
    );
    assert.ok(
      (await textList(page.locator('#filter-project option'))).includes('Proyek Sintetis Browser'),
      'Penanda proyek baru harus tersedia di filter bersama.',
    );
    await page.locator('#filter-project').selectOption('Proyek Sintetis Browser');
    await page.locator('.app-nav a[href="#/ringkasan"]').click();
    await page.waitForSelector('#home-heading');
    await page.waitForSelector('.sy-panel__sub');
    assert.match(
      normalize(await page.locator('.sy-panel__sub').innerText()),
      /Project tag: Proyek Sintetis Browser/,
    );
    assert.match(
      normalize(await page.locator('.sy-filter-note').innerText()),
      /Cash flow covers all transactions/,
    );
    assert.equal(
      requests.length,
      networkBeforeAnalysisFlow,
      'Alur analisis dan koreksi tidak boleh memicu permintaan jaringan tambahan.',
    );
    assert.deepEqual(cspViolations, [], 'Alur analisis dan koreksi tidak boleh melanggar CSP.');

    const finalDump = await readStoreDump(page);
    await assertNoPdfBytesInDump(page, finalDump);
    assert.equal(finalDump.reports.length, 7);
    assert.ok(
      finalDump.reports.every((report) => report.fileName.toLowerCase().includes('sintetis')),
      'IndexedDB hanya boleh berisi laporan sintetis pada verifikasi ini.',
    );
    const finalRules = finalDump.rules[0]?.value;
    assert.ok(finalRules, 'Aturan tersimpan harus tersedia setelah koreksi.');
    assert.equal(Object.keys(finalRules.categoryCorrections ?? {}).length, 1);
    assert.equal(Object.keys(finalRules.projectTags ?? {}).length, 1);
    assert.deepEqual(finalRules.projectTagNames, ['Proyek Sintetis Browser']);
    assert.equal(Object.keys(finalRules.dedupe ?? {}).length, 1);
    const finalBrowserStorage = await page.evaluate(async () => ({
      localStorage: localStorage.length,
      sessionStorage: sessionStorage.length,
      databases: (await indexedDB.databases()).map((entry) => entry.name),
      caches: typeof caches === 'undefined' ? 0 : (await caches.keys()).length,
    }));
    assert.deepEqual(finalBrowserStorage, {
      localStorage: 0,
      sessionStorage: 0,
      databases: ['rekon'],
      caches: 0,
    });

    /* ---------- 17. Konteks terpisah 390px: hanya perkiraan Gojek, tanpa overflow & tanpa header mutasi ---------- */
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
      isMobile: true,
      hasTouch: true,
    });
    const mobileCspViolations = await installCspTracking(mobileContext);
    const mobilePage = await mobileContext.newPage();
    const mobileErrors = [];
    mobilePage.on('console', (message) => {
      if (message.type() === 'error') mobileErrors.push(message.text());
    });
    mobilePage.on('pageerror', (error) => mobileErrors.push(error.message));
    await mobilePage.goto(url, { waitUntil: 'networkidle' });
    await mobilePage.waitForFunction(() => document.querySelector('.dropzone')?.disabled === false);
    await mobilePage
      .locator('#pdf-input')
      .setInputFiles(path.join(workDir, 'riwayat-pesanan-gojek-sintetis.pdf'));
    await mobilePage.waitForFunction(
      () =>
        document.querySelectorAll('.estimate-card').length === 1 &&
        document.querySelector('.estimate-card')?.getAttribute('data-save-state') === 'saved',
      null,
      { timeout: 45000 },
    );
    await mobilePage.waitForFunction(() => document.querySelector('.dropzone')?.disabled === false);
    assert.equal(await mobilePage.locator('.result-card').count(), 0);
    assert.equal(await mobilePage.locator('.results-head').count(), 0);
    assert.equal(await mobilePage.locator('.batch-summary').count(), 0);
    assert.equal(await mobilePage.locator('.info-card').count(), 0);
    assert.equal(await mobilePage.locator('.estimates-section').count(), 1);
    assert.equal(await mobilePage.locator('.estimate-card').count(), 1);
    assert.match(
      normalize((await mobilePage.locator('.page').getAttribute('class')) ?? ''),
      /page--has-data/,
    );
    const mobileMetrics = await mobilePage.evaluate(() => {
      const scroll = document.querySelector('.estimate-card .table-scroll');
      const meta = document.querySelector('.estimates-meta');
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        tableOverflowX: scroll ? getComputedStyle(scroll).overflowX : null,
        metaTextAlign: meta ? getComputedStyle(meta).textAlign : null,
      };
    });
    assert.equal(mobileMetrics.scrollWidth, mobileMetrics.innerWidth);
    assert.equal(mobileMetrics.tableOverflowX, 'auto');
    assert.equal(mobileMetrics.metaTextAlign, 'left');
    const mobileGojekText = normalize(await mobilePage.locator('body').innerText());
    assert.ok(
      mobileGojekText.includes('Jumlah perkiraan Rp194.500,00 (di luar total terverifikasi)'),
    );
    assert.ok(mobileGojekText.includes('21/12/2026 · 7:42 AM'));
    for (const address of gojekAddresses) {
      assert.ok(!mobileGojekText.includes(address));
    }
    assert.deepEqual(mobileErrors, []);
    assert.deepEqual(mobileCspViolations, [], 'Tampilan 390px tidak boleh melanggar CSP.');
    await mobilePage.screenshot({ path: mobileGojekScreenshotPath, fullPage: true });
    await mobileContext.close();

    /* ---------- 18. Home Sinyal v2 (#18): dua bulan, transfer internal, kartu lintas bulan, desktop & mobile ---------- */
    const homeFiles = [
      'home-bca-nov-sintetis.pdf',
      'home-bca-des-sintetis.pdf',
      'home-seabank-des-sintetis.pdf',
      'home-jenius-usd-des-sintetis.pdf',
      'home-kartu-okt-sintetis.pdf',
      'home-kartu-nov-sintetis.pdf',
    ].map((name) => path.join(workDir, name));

    async function verifyHomeFlow(contextOptions, screenshotPath, extended) {
      const context = await browser.newContext(contextOptions);
      const homeCspViolations = await installCspTracking(context);
      const homePage = await context.newPage();
      const homeRequests = [];
      const homeErrors = [];
      homePage.on('request', (request) => homeRequests.push(request.url()));
      homePage.on('console', (message) => {
        if (message.type() === 'error') homeErrors.push(message.text());
      });
      homePage.on('pageerror', (error) => homeErrors.push(error.message));
      await homePage.goto(url, { waitUntil: 'networkidle' });
      await waitForIdle(homePage);
      const homeNetworkBaseline = homeRequests.length;
      if (extended) {
        await homePage.evaluate(() => {
          window.location.hash = '#/ringkasan';
        });
        await homePage.waitForSelector('[data-empty-state="no-reports"]');
        const noReportsText = normalize(
          await homePage.locator('[data-empty-state="no-reports"]').innerText(),
        );
        assert.match(noReportsText, /No reports yet/i);
        assert.match(noReportsText, /Add a report/);
        const noReportsAction = homePage.locator(
          '[data-empty-state="no-reports"] a.sy-btn--primary[href="#/laporan"]',
        );
        assert.equal(await noReportsAction.count(), 1);
        const noReportsActionStyle = await noReportsAction.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            color: style.color,
            backgroundColor: style.backgroundColor,
            minHeight: style.minHeight,
            fontSize: style.fontSize,
          };
        });
        assert.deepEqual(noReportsActionStyle, {
          color: 'rgb(11, 15, 5)',
          backgroundColor: 'rgb(200, 245, 63)',
          minHeight: '40px',
          fontSize: '13px',
        });
        await homePage.locator('[data-empty-state="no-reports"] a[href="#/laporan"]').click();
        await homePage.waitForSelector('#laporan-heading');
        await waitForIdle(homePage);
      }
      await homePage.locator('#pdf-input').setInputFiles(homeFiles);
      await waitForCards(homePage, 6);
      await waitForIdle(homePage);
      assert.equal(
        homeRequests.length,
        homeNetworkBaseline,
        'Impor berkas Home sintetis tidak boleh memicu permintaan jaringan.',
      );
      await homePage.locator('.app-nav a[href="#/ringkasan"]').click();
      await homePage.waitForSelector('#home-heading');
      await homePage.waitForSelector('.home-net-value');
      assert.equal(
        normalize(await homePage.locator('.home-period-label').innerText()),
        'DECEMBER 2026',
      );
      assert.equal(
        normalize(await homePage.locator('.home-net-value').innerText()),
        '+Rp7,752,500.00',
      );
      assert.equal(
        normalize(await homePage.locator('.home-cash-in').innerText()),
        'Rp8,000,000.00',
      );
      assert.equal(normalize(await homePage.locator('.home-cash-out').innerText()), 'Rp247,500.00');
      assert.equal(
        normalize(await homePage.locator('.home-spending-total').innerText()),
        'Rp47,500.00',
      );
      assert.match(
        normalize(await homePage.locator('.home-shell .sy-catlist').innerText()),
        /Food & dining\s+Rp45,000\.00/,
      );
      assert.equal(
        normalize(await homePage.locator('[data-metric="untracked"]').innerText()),
        'Rp200,000.00',
      );
      const outsideAmounts = await textList(homePage.locator('.sy-other__list li strong'));
      assert.deepEqual(outsideAmounts, ['Rp300,000.00', 'Rp0.00']);
      assert.ok(await homePage.locator('[data-provisional="true"]').isVisible());
      assert.match(
        normalize(await homePage.locator('[data-provisional="true"]').innerText()),
        /Provisional totals/i,
      );

      const homePeriodSelect = homePage.locator('#home-period');
      if (extended) {
        const decProvisional = homePage.locator('[data-provisional="true"]');
        const decProvisionalText = normalize(await decProvisional.innerText());
        assert.match(decProvisionalText, /Some days in this period have no statement data yet\./);
        assert.match(decProvisionalText, /Affected files:.*home-bca-des-sintetis\.pdf/);
        assert.equal(
          await decProvisional
            .locator('a')
            .filter({ hasText: 'View source reports' })
            .getAttribute('href'),
          '#/laporan',
        );
        assert.equal(
          await decProvisional.locator('a').filter({ hasText: 'Add a report' }).count(),
          0,
        );
        await decProvisional.locator('a').filter({ hasText: 'View source reports' }).click();
        await homePage.waitForSelector('#laporan-heading');
        await homePage.locator('.app-nav a[href="#/ringkasan"]').click();
        await homePage.waitForSelector('#home-heading');
        await homePage.waitForSelector('.home-net-value');

        await homePage
          .locator('.sy-link')
          .filter({ hasText: 'View spending transactions' })
          .click();
        await homePage.waitForSelector('#transaksi-heading');
        assert.equal(await homePage.locator('#filter-kind').inputValue(), 'pengeluaran');
        await homePage.locator('.app-nav a[href="#/ringkasan"]').click();
        await homePage.waitForSelector('#home-heading');
        await homePage.waitForSelector('.home-net-value');
        await homePage.locator('.sy-link').filter({ hasText: 'View untracked' }).click();
        await homePage.waitForSelector('#transaksi-heading');
        assert.equal(await homePage.locator('#filter-kind').inputValue(), 'dana-belum-terlacak');
        await homePage.locator('.app-nav a[href="#/ringkasan"]').click();
        await homePage.waitForSelector('#home-heading');
        await homePage.waitForSelector('.home-net-value');
      }
      await homePeriodSelect.selectOption('2026-11');
      await homePage.waitForFunction(
        () => document.querySelector('.home-period-label')?.textContent?.trim() === 'NOVEMBER 2026',
      );
      assert.equal(
        normalize(await homePage.locator('.home-net-value').innerText()),
        '+Rp4,470,000.00',
      );
      assert.equal(
        normalize(await homePage.locator('.home-cash-in').innerText()),
        'Rp5,000,000.00',
      );
      assert.equal(normalize(await homePage.locator('.home-cash-out').innerText()), 'Rp530,000.00');
      assert.equal(
        normalize(await homePage.locator('.home-spending-total').innerText()),
        'Rp30,000.00',
      );
      assert.match(
        normalize(await homePage.locator('.home-shell .sy-catlist').innerText()),
        /Food & dining\s+Rp30,000\.00/,
      );
      assert.deepEqual(await textList(homePage.locator('.sy-other__list li strong')), [
        'Rp0.00',
        'Rp500,000.00',
      ]);

      await homePeriodSelect.selectOption('2026-10');
      await homePage.waitForFunction(
        () => document.querySelector('.home-period-label')?.textContent?.trim() === 'OCTOBER 2026',
      );
      assert.equal(normalize(await homePage.locator('.home-net-value').innerText()), 'Rp0.00');
      assert.equal(normalize(await homePage.locator('.home-cash-out').innerText()), 'Rp0.00');
      assert.equal(
        normalize(await homePage.locator('.home-spending-total').innerText()),
        'Rp500,000.00',
      );
      assert.match(
        normalize(await homePage.locator('.home-shell .sy-catlist').innerText()),
        /Everyday shopping\s+Rp500,000\.00/,
      );

      if (extended) {
        await homePeriodSelect.selectOption('2026-12');
        await homePage.waitForFunction(
          () =>
            document.querySelector('.home-period-label')?.textContent?.trim() === 'DECEMBER 2026',
        );
        await homePage.locator('#home-currency').selectOption('USD');
        await homePage.waitForFunction(
          () =>
            document.querySelector('.home-spending-total')?.textContent?.trim() === 'USD 1,250.00',
        );
        assert.equal(
          normalize(await homePage.locator('.home-net-value').innerText()),
          '-USD 1,250.00',
        );
        assert.equal(normalize(await homePage.locator('.home-cash-in').innerText()), 'USD 0.00');
        assert.equal(
          normalize(await homePage.locator('.home-cash-out').innerText()),
          'USD 1,250.00',
        );
        assert.match(
          normalize(await homePage.locator('.home-shell .sy-catlist').innerText()),
          /Food & dining\s+USD 1,250\.00/,
        );
        assert.equal(
          await homePage.locator('[data-provisional="true"]').count(),
          0,
          'Hasil lengkap tanpa alasan sementara tidak boleh menampilkan pemberitahuan sementara.',
        );

        await homePeriodSelect.selectOption('2026-10');
        await homePage.waitForSelector('[data-empty-state="no-transactions"]');
        const noTransactionsText = normalize(
          await homePage.locator('[data-empty-state="no-transactions"]').innerText(),
        );
        assert.match(noTransactionsText, /No transactions for this selection/);
        assert.match(noTransactionsText, /There are no USD transactions in October 2026\./);
        assert.match(noTransactionsText, /Change month/);
        assert.match(noTransactionsText, /Change currency/);
        const emptyProvisional = homePage.locator('[data-provisional="true"]');
        assert.ok(await emptyProvisional.isVisible());
        assert.match(
          normalize(await emptyProvisional.innerText()),
          /Some days in this period have no statement data yet\./,
        );
        assert.equal(
          await emptyProvisional
            .locator('a')
            .filter({ hasText: 'Add a report' })
            .getAttribute('href'),
          '#/laporan',
        );
        assert.equal(
          await emptyProvisional.locator('a').filter({ hasText: 'View source reports' }).count(),
          0,
        );
        await homePage
          .locator('[data-empty-state="no-transactions"] button')
          .filter({ hasText: 'Change currency' })
          .click();
        assert.equal(await homePage.evaluate(() => document.activeElement?.id), 'home-currency');

        await homePage.locator('#home-currency').selectOption('IDR');
        await homePeriodSelect.selectOption('2026-12');
        await homePage.waitForFunction(
          () =>
            document.querySelector('.home-spending-total')?.textContent?.trim() === 'Rp47,500.00',
        );

        await homePage.locator('.sy-rail__item[href="#/transaksi"]').click();
        await homePage.waitForSelector('#transaksi-heading');
        const kopiRow = homePage.locator('tr.tx-row').filter({ hasText: 'KOPI DESEMBER SINTETIS' });
        await kopiRow.waitFor({ state: 'visible' });
        await kopiRow.locator('.project-trigger').click();
        const homeTagDialog = homePage.locator('dialog.project-tag-dialog');
        await homeTagDialog.waitFor({ state: 'visible' });
        await homeTagDialog.locator('#new-project-tag').fill('Proyek Home');
        await homeTagDialog.locator('.btn-primary').click();
        await homeTagDialog.waitFor({ state: 'hidden', timeout: 15000 });
        await homePage.locator('.app-nav a[href="#/ringkasan"]').click();
        await homePage.waitForSelector('#home-heading');
        await homePage.locator('#home-project').selectOption('Proyek Home');
        await homePage.waitForFunction(
          () =>
            document.querySelector('.home-spending-total')?.textContent?.trim() === 'Rp45,000.00',
        );
        assert.match(
          normalize(await homePage.locator('.sy-panel__sub').innerText()),
          /Project tag: Proyek Home/,
        );
        assert.equal(
          normalize(await homePage.locator('.home-cash-in').innerText()),
          'Rp8,000,000.00',
        );
        assert.equal(
          normalize(await homePage.locator('.home-cash-out').innerText()),
          'Rp247,500.00',
        );
        assert.equal(await homePage.locator('.sy-catlist .sy-cat').count(), 1);
        assert.match(
          normalize(await homePage.locator('.home-shell .sy-catlist').innerText()),
          /Food & dining\s+Rp45,000\.00/,
        );
        assert.match(
          normalize(await homePage.locator('.sy-filter-note').innerText()),
          /Cash flow covers all transactions/,
        );

        await homePeriodSelect.selectOption('2026-11');
        await homePage.waitForSelector('[data-empty-state="no-project-spending"]');
        const noProjectText = normalize(
          await homePage.locator('[data-empty-state="no-project-spending"]').innerText(),
        );
        assert.match(noProjectText, /No Spending for project tag "Proyek Home" in November 2026\./);
        assert.match(noProjectText, /Clear project filter/);
        assert.equal(
          normalize(await homePage.locator('.home-cash-in').innerText()),
          'Rp5,000,000.00',
        );
        assert.equal(
          normalize(await homePage.locator('.home-cash-out').innerText()),
          'Rp530,000.00',
        );
        await homePage.locator('[data-empty-state="no-project-spending"] button').click();
        await homePage.waitForFunction(
          () =>
            document.querySelector('.home-spending-total')?.textContent?.trim() === 'Rp30,000.00',
        );
        assert.equal(await homePage.locator('#home-project').inputValue(), 'semua');
        await homePeriodSelect.selectOption('2026-12');
        await homePage.waitForFunction(
          () =>
            document.querySelector('.home-spending-total')?.textContent?.trim() === 'Rp47,500.00',
        );
      }

      await homePage.screenshot({ path: screenshotPath, fullPage: true });
      assert.equal(
        homeRequests.length,
        homeNetworkBaseline,
        'Home tidak boleh memicu permintaan jaringan tambahan.',
      );
      assert.ok(
        homeRequests.every((requestUrl) => new URL(requestUrl).origin === origin),
        'Home hanya boleh memuat sumber dari origin lokal.',
      );
      assert.deepEqual(homeErrors, []);
      assert.deepEqual(homeCspViolations, [], 'Home tidak boleh melanggar CSP.');
      await assertNoPdfBytesInDump(homePage, await readStoreDump(homePage));
      if (contextOptions.viewport.width <= 820) {
        const mobileHome = await homePage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          bottomNavVisible:
            getComputedStyle(document.querySelector('.sy-bottomnav')).display !== 'none',
          railVisible: getComputedStyle(document.querySelector('.sy-rail')).display !== 'none',
          heroVisible: document.querySelector('.home-net-value')?.getBoundingClientRect().width > 0,
        }));
        assert.equal(mobileHome.scrollWidth, mobileHome.innerWidth);
        assert.equal(mobileHome.bottomNavVisible, true);
        assert.equal(mobileHome.railVisible, false);
        assert.equal(mobileHome.heroVisible, true);
      }
      await context.close();
    }

    await verifyHomeFlow(
      { viewport: { width: 1440, height: 1000 } },
      homeDesktopScreenshotPath,
      true,
    );
    await verifyHomeFlow(
      {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
      },
      homeMobileScreenshotPath,
      false,
    );

    assert.ok(
      requests.every((request) => new URL(request.url).origin === origin),
      'Semua permintaan harus ke origin lokal.',
    );
    assert.deepEqual(failedResponses, [], 'Ada sumber daya lokal yang gagal dimuat.');
    assert.deepEqual(failedRequests, [], 'Ada permintaan jaringan yang gagal atau diblokir.');
    assert.deepEqual(consoleErrors, [], 'Ada error di konsol browser.');
    assert.equal(pageErrors.length, 0, `Kesalahan halaman: ${pageErrors.join(' | ')}`);
    assert.deepEqual(cspViolations, [], 'Tidak boleh ada pelanggaran Content-Security-Policy.');

    console.log('Verifikasi browser lulus.');
    console.log(`Browser: ${executablePath}`);
    console.log(`URL: ${url}`);
    console.log(
      `Header keamanan diterapkan dari dist/_headers: ${Object.keys(previewHeaders).length}`,
    );
    console.log(`Permintaan jaringan sebelum unggah: ${beforeUploadRequests}`);
    console.log(
      `Permintaan jaringan sesudah unggah batch: ${afterReloadCount - beforeUploadRequests}`,
    );
    console.log(
      `Permintaan jaringan selama analisis & koreksi: ${requests.length - networkBeforeAnalysisFlow}`,
    );
    console.log(
      'Uji: simpan 7 laporan, muat ulang, hapus satu, pilih ulang PDF (cocok/tidak cocok/terkunci), impor ulang identik, kuota penuh + retry otomatis & manual, hapus semua + muat ulang, tanpa byte PDF di IndexedDB, Jenius dua varian (4 blok per berkas, chip mata uang, validasi per blok, muat ulang, blok selisih), Jenius Kartu Kredit (metadata kartu, 4 ubin, chip jenis, nominal asal + kurs, periode lintas tahun, muat ulang), GoPay (GoPay Saldo + GoPay Tabungan, ID terpotong lintas baris & halaman, jam, metode, pill Top-up, validasi ringkasan, muat ulang), Gojek (perkiraan terpisah, AM/PM, layanan & metode, nomor pesanan pulih, tanpa alamat di DOM/IndexedDB, hapus kartu, muat ulang, mode hanya-perkiraan 390px), header CSP diterapkan, Ringkasan bulanan + Peta aliran dana + keputusan tinjauan + koreksi Kategori & Penanda proyek tanpa permintaan jaringan tambahan, tanpa pelanggaran CSP, dan penyimpanan bebas byte PDF.',
    );
    console.log(`Tangkapan layar: ${screenshotPath}`);
    console.log(`Tangkapan layar data tersimpan: ${detailScreenshotPath}`);
    console.log(`Tangkapan layar Jenius: ${jeniusScreenshotPath}`);
    console.log(`Tangkapan layar Jenius CC: ${ccScreenshotPath}`);
    console.log(`Tangkapan layar GoPay: ${gopayScreenshotPath}`);
    console.log(`Tangkapan layar Gojek: ${gojekScreenshotPath}`);
    console.log(`Tangkapan layar Gojek 390px: ${mobileGojekScreenshotPath}`);
    console.log(`Tangkapan layar Home Sinyal: ${homeDesktopScreenshotPath}`);
    console.log(`Tangkapan layar Home Sinyal 390px: ${homeMobileScreenshotPath}`);
  } catch (error) {
    const failurePath = path.join(workDir, 'rekon-import-gagal.png');
    if (browser) {
      const pages = browser.contexts().flatMap((item) => item.pages());
      const firstPage = pages[0];
      if (firstPage)
        await firstPage.screenshot({ path: failurePath, fullPage: true }).catch(() => {});
    }
    console.error('Verifikasi browser gagal:', error);
    throw error;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.close().catch(() => {});
    for (const entry of readdirSync(workDir, { withFileTypes: true })) {
      const full = path.join(workDir, entry.name);
      if (entry.isDirectory()) rmSync(full, { recursive: true, force: true });
      else if (entry.name.toLowerCase().endsWith('.pdf')) rmSync(full, { force: true });
    }
  }
}

await main();
