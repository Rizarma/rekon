import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';
import { preview } from 'vite';

import {
  buildAmbiguousBankPdf,
  buildBcaStatementPdf,
  buildForeignBankPdf,
  buildImageOnlyPdf,
  buildOverflowStatementPdf,
  buildSeaBankStatementPdf,
  buildTahapanStatementPdf,
} from '../tests/support/pdf-fixture.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const distIndex = path.join(repoRoot, 'dist', 'index.html');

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
    ['tahapan-november-2026-sintetis.pdf', buildTahapanStatementPdf()],
    ['tahapan-usd-sintetis.pdf', buildTahapanStatementPdf({ currency: 'USD' })],
    ['varian-ambigu-sintetis.pdf', buildTahapanStatementPdf({ ambiguousVariant: true })],
    ['nominal-raksasa-sintetis.pdf', buildOverflowStatementPdf()],
    ['seabank-januari-sintetis.pdf', buildSeaBankStatementPdf()],
    ['varian-campur-seabank-bca-sintetis.pdf', buildAmbiguousBankPdf()],
  ]);
  for (const [name, bytes] of fixtures) {
    writeFileSync(path.join(workDir, name), bytes);
  }

  const screenshotPath = path.join(workDir, 'rekon-import.png');
  let server;
  let browser;

  try {
    server = await preview({
      root: repoRoot,
      preview: { host: '127.0.0.1', port: 4173, strictPort: true },
    });
    const url = server.resolvedUrls?.local?.[0] ?? 'http://127.0.0.1:4173/';
    const origin = new URL(url).origin;

    browser = await chromium.launch({ executablePath, headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();

    const requests = [];
    const consoleErrors = [];
    const pageErrors = [];
    const failedResponses = [];
    page.on('request', (request) => {
      requests.push({ url: request.url(), method: request.method() });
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

    await page.goto(url, { waitUntil: 'networkidle' });
    assert.match(normalize(await page.locator('h1').innerText()), /Periksa mutasi rekening/);
    assert.match(normalize(await page.locator('.dropzone').innerText()), /Pilih berkas PDF/);
    const beforeUploadRequests = requests.length;
    assert.ok(
      requests.every((request) => new URL(request.url).origin === origin),
      'Halaman awal memuat sumber di luar origin lokal.',
    );

    await page
      .locator('#pdf-input')
      .setInputFiles([...fixtures.keys()].map((name) => path.join(workDir, name)));
    await page.waitForFunction(
      () => document.querySelectorAll('.result-card').length === 13,
      null,
      {
        timeout: 45000,
      },
    );
    await page.waitForFunction(
      () => document.querySelector('.dropzone')?.disabled === false,
      null,
      { timeout: 45000 },
    );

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
    assert.equal(await validCard.locator('tbody tr').count(), 5);
    assert.deepEqual(await rowCells(validCard, 0), [
      '02/01/2026',
      'TRSF E-BANKING DB 0201/WS0001',
      'Rp250.000,00',
      '—',
      '-Rp250.000,00',
      'Rp750.000,00',
      'laporan-bca-sintetis.pdfHalaman 1',
    ]);
    const lintasHalaman = await rowCells(validCard, 3);
    assert.equal(lintasHalaman[0], '05/01/2026');
    assert.equal(
      lintasHalaman[1],
      'TRSF E-BANKING DB 0501/WS0003 KETERANGAN LANJUTAN LINTAS HALAMAN',
    );
    assert.equal(lintasHalaman[2], 'Rp75.500,00');
    assert.equal(lintasHalaman[4], '-Rp75.500,00');
    assert.equal(lintasHalaman[5], 'Rp1.074.500,00');
    assert.match(lintasHalaman[6] ?? '', /laporan-bca-sintetis\.pdf\s*Halaman 1, 2$/);
    assert.deepEqual(await rowCells(validCard, 4), [
      '06/01/2026',
      'SETORAN TUNAI',
      '—',
      'Rp250.000,00',
      '+Rp250.000,00',
      'Rp1.324.500,00',
      'laporan-bca-sintetis.pdfHalaman 2',
    ]);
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
    assert.deepEqual(await rowCells(tanpaSaldoCard, 0), [
      '02/01/2026',
      'TRSF E-BANKING DB 0201/WS0001',
      'Rp250.000,00',
      '—',
      '-Rp250.000,00',
      'Tidak tersedia',
      'tanpa-saldo-sintetis.pdfHalaman 1',
    ]);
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
    assert.deepEqual(await rowCells(tahapanCard, 0), [
      '02/11/2026',
      'TRSF E-BANKING DB 0201/WS0001 REF 123456',
      'Rp250.000,00',
      '—',
      '-Rp250.000,00',
      'Rp750.000,00',
      'tahapan-november-2026-sintetis.pdfHalaman 1',
    ]);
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
    assert.match(tahapanLintas[6] ?? '', /tahapan-november-2026-sintetis\.pdf\s*Halaman 1, 2$/);
    assert.deepEqual(await rowCells(tahapanCard, 4), [
      '06/11/2026',
      'SETORAN TUNAI',
      '—',
      'Rp100.000,00',
      '+Rp100.000,00',
      'Rp1.259.500,00',
      'tahapan-november-2026-sintetis.pdfHalaman 2',
    ]);
    assert.match(normalize(await tahapanCard.locator('.validation').innerText()), /Saldo cocok/);
    assert.match(
      normalize(await tahapanCard.locator('.balance-facts').innerText()),
      /Rp1\.000\.000,00.*Rp1\.249\.500,00/,
    );

    const tahapanUsdCard = cards.nth(8);
    assert.equal(
      normalize(await tahapanUsdCard.locator('h3').innerText()),
      'tahapan-usd-sintetis.pdf',
    );
    assert.equal(
      normalize(await tahapanUsdCard.locator('.file-meta').innerText()),
      'BCA · Rekening Tahapan · Periode November 2026 · 6 transaksi · 2 halaman',
    );
    assert.deepEqual(await rowCells(tahapanUsdCard, 0), [
      '02/11/2026',
      'TRSF E-BANKING DB 0201/WS0001 REF 123456',
      'USD 250.000,00',
      '—',
      '-USD 250.000,00',
      'USD 750.000,00',
      'tahapan-usd-sintetis.pdfHalaman 1',
    ]);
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
    assert.deepEqual(await rowCells(overflowCard, 0), [
      '02/01/2026',
      'KREDIT BESAR SINTETIS SATU',
      '—',
      'Rp90.071.992.547.409,91',
      '+Rp90.071.992.547.409,91',
      'Tidak tersedia',
      'nominal-raksasa-sintetis.pdfHalaman 1',
    ]);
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
    assert.deepEqual(await rowCells(seaBankCard, 0), [
      '02/01/2026',
      'Transfer TRANSFER KE REKENING TABUNGAN LAIN A/N NASABAH CONTOH',
      'Rp250.000,00',
      '—',
      '-Rp250.000,00',
      'Rp750.000,00',
      'seabank-januari-sintetis.pdfHalaman 1',
    ]);
    const seaBankLintas = await rowCells(seaBankCard, 5);
    assert.equal(seaBankLintas[0], '07/01/2026');
    assert.equal(seaBankLintas[1], 'Pembayaran PEMBAYARAN BELANJA ONLINE TOKO SINTETIS CONTOH');
    assert.equal(seaBankLintas[2], 'Rp75.500,00');
    assert.equal(seaBankLintas[4], '-Rp75.500,00');
    assert.equal(seaBankLintas[5], 'Rp1.059.500,00');
    assert.match(seaBankLintas[6] ?? '', /seabank-januari-sintetis\.pdf\s*Halaman 1, 2$/);
    assert.deepEqual(await rowCells(seaBankCard, 6), [
      '08/01/2026',
      'Bunga BUNGA TABUNGAN',
      '—',
      'Rp3.000,00',
      '+Rp3.000,00',
      'Rp1.062.500,00',
      'seabank-januari-sintetis.pdfHalaman 2',
    ]);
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

    const storage = await page.evaluate(async () => ({
      localStorage: localStorage.length,
      sessionStorage: sessionStorage.length,
      indexedDb: (await indexedDB.databases()).length,
      caches: typeof caches === 'undefined' ? 0 : (await caches.keys()).length,
    }));
    assert.deepEqual(storage, { localStorage: 0, sessionStorage: 0, indexedDb: 0, caches: 0 });

    const uploadRequests = requests.slice(beforeUploadRequests);
    assert.deepEqual(uploadRequests, [], 'Membaca PDF tidak boleh memicu permintaan jaringan.');
    assert.deepEqual(failedResponses, [], 'Ada sumber daya lokal yang gagal dimuat.');
    assert.deepEqual(consoleErrors, [], 'Ada error di konsol browser.');
    assert.equal(pageErrors.length, 0, `Kesalahan halaman: ${pageErrors.join(' | ')}`);

    await page.screenshot({ path: screenshotPath, fullPage: true });

    await page.locator('.btn-ghost').click();
    await page.waitForFunction(() => document.querySelectorAll('.result-card').length === 0);
    assert.match(normalize(await page.locator('.results').innerText()), /Mutasi terbaca/);

    await page.locator('#pdf-input').setInputFiles(path.join(workDir, 'laporan-bca-sintetis.pdf'));
    await page.waitForFunction(() => document.querySelectorAll('.result-card').length === 1, null, {
      timeout: 30000,
    });
    await page.waitForFunction(
      () => document.querySelector('.dropzone')?.disabled === false,
      null,
      {
        timeout: 30000,
      },
    );
    assert.equal(
      normalize(await cards.nth(0).locator('h3').innerText()),
      'laporan-bca-sintetis.pdf',
    );
    assert.equal(await cards.nth(0).locator('tbody tr').count(), 5);
    assert.equal(
      normalize(await page.locator('.results-count').innerText()),
      '1 berkas · 2 halaman',
    );
    const storageAfterReimport = await page.evaluate(async () => ({
      localStorage: localStorage.length,
      sessionStorage: sessionStorage.length,
      indexedDb: (await indexedDB.databases()).length,
      caches: typeof caches === 'undefined' ? 0 : (await caches.keys()).length,
    }));
    assert.deepEqual(storageAfterReimport, {
      localStorage: 0,
      sessionStorage: 0,
      indexedDb: 0,
      caches: 0,
    });

    console.log('Verifikasi browser lulus.');
    console.log(`Browser: ${executablePath}`);
    console.log(`URL: ${url}`);
    console.log(`Permintaan jaringan sebelum unggah: ${beforeUploadRequests}`);
    console.log(`Permintaan jaringan setelah memilih PDF: ${uploadRequests.length}`);
    console.log(`Penyimpanan browser setelah impor: ${JSON.stringify(storage)}`);
    console.log('Error konsol: tidak ada');
    console.log(`Tangkapan layar: ${screenshotPath}`);
  } catch (error) {
    const failurePath = path.join(workDir, 'rekon-import-gagal.png');
    if (browser) {
      const pages = browser.contexts().flatMap((context) => context.pages());
      const firstPage = pages[0];
      if (firstPage)
        await firstPage.screenshot({ path: failurePath, fullPage: true }).catch(() => {});
    }
    console.error('Verifikasi browser gagal:', error);
    throw error;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.close().catch(() => {});
    for (const name of readdirSync(workDir)) {
      if (name.toLowerCase().endsWith('.pdf')) rmSync(path.join(workDir, name), { force: true });
    }
  }
}

await main();
