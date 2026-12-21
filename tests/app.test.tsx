import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import App, {
  BatchResults,
  EstimateCard,
  EstimatesSection,
  ResultCard,
  type ReportEntry,
} from '../src/App';
import { mergeEntriesByKey } from '../src/mergeEntries';
import {
  DeleteAllDialog,
  DeleteReportDialog,
  QuotaDialog,
  StoragePanel,
  type StoragePanelProps,
} from '../src/Data';
import { PdfSourceDialogs, PickerSlot } from '../src/PdfViewerDialog';
import { readBatch } from '../src/import';
import { money, type ImportResult, type Row, type Statement } from '../src/model';
import {
  buildBcaStatementPdf,
  buildForeignBankPdf,
  buildGoPayStatementPdf,
  buildGojekOrderHistoryPdf,
  buildImageOnlyPdf,
  buildJeniusCreditCardPdf,
  buildJeniusStatementPdf,
  buildSeaBankStatementPdf,
  buildTahapanStatementPdf,
} from './support/pdf-fixture.mjs';

function pdfFile(bytes: Uint8Array, name: string): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], name, { type: 'application/pdf' });
}

function bucket(html: string, marker: string): string {
  const start = html.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = html.indexOf('</article>', start);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end + '</article>'.length);
}

function displayEntries(results: ImportResult[]): ReportEntry[] {
  return results.map((result, index) => {
    const key = result.fingerprint ?? `uji-${index}`;
    const hasRows = result.statements.some((statement) => statement.rows.length > 0);
    return {
      key,
      id: key,
      result,
      saveState: hasRows ? 'saved' : 'not-persisted',
    };
  });
}

async function mixedBatch(): Promise<ImportResult[]> {
  const files = [
    pdfFile(buildBcaStatementPdf(), 'laporan-valid.pdf'),
    pdfFile(buildTahapanStatementPdf({ currency: 'USD' }), 'tahapan-usd.pdf'),
    pdfFile(buildBcaStatementPdf({ closingBalance: '9,999,999.00' }), 'selisih.pdf'),
    pdfFile(buildBcaStatementPdf({ omitBalances: true }), 'tanpa-saldo.pdf'),
    pdfFile(buildTahapanStatementPdf({ ambiguousVariant: true }), 'ambigu.pdf'),
    pdfFile(buildImageOnlyPdf(), 'pindai.pdf'),
    pdfFile(buildBcaStatementPdf({ encrypt: { userPassword: 'sandi-sintetis' } }), 'terkunci.pdf'),
    pdfFile(buildForeignBankPdf(), 'bank-lain.pdf'),
    pdfFile(new TextEncoder().encode('bukan PDF, data sintetis'), 'rusak.pdf'),
  ];
  return readBatch(files);
}

function panelProps(overrides: Partial<StoragePanelProps> = {}): StoragePanelProps {
  return {
    status: 'ready',
    persistedReports: 0,
    persistedTransactions: 0,
    unsavedReports: 0,
    hasRules: false,
    onRequestClearAll: () => undefined,
    ...overrides,
  };
}

describe('BatchResults', () => {
  it('menampilkan periode, status, ringkasan per status serta mata uang, chip simpan, dan tombol hapus', async () => {
    const results = await mixedBatch();
    const html = renderToStaticMarkup(<BatchResults entries={displayEntries(results)} />);

    expect(html).toContain('9 berkas · 12 halaman');
    expect(html).toContain(
      'BCA · Rekening Tahapan · Periode Januari 2026 · 5 transaksi · 2 halaman',
    );
    expect(html).toContain(
      'BCA · Rekening Tahapan · Periode November 2026 · 6 transaksi · 2 halaman',
    );
    expect(html).not.toContain('Bersihkan hasil');

    const statuses = [...html.matchAll(/aria-label="Status berkas: ([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(statuses).toEqual([
      'Terverifikasi',
      'Terverifikasi',
      'Perlu ditinjau',
      'Perlu ditinjau',
      'Ditolak',
      'Ditolak',
      'Ditolak',
      'Ditolak',
      'Ditolak',
    ]);
    expect(html).toContain('status-ok');
    expect(html).toContain('status-warning');
    expect(html).toContain('status-danger');

    const verified = bucket(html, 'aria-label="Terverifikasi: 2 berkas"');
    expect(verified).toContain('11 transaksi');
    expect(verified).not.toContain('16 transaksi');
    expect(verified).not.toContain('19 transaksi');
    expect(verified).toContain('IDR');
    expect(verified).toContain('Masuk Rp750.000,00');
    expect(verified).toContain('Keluar Rp425.500,00');
    expect(verified).not.toContain('Rp1.500.000,00');
    expect(verified).toContain('USD');
    expect(verified).toContain('Masuk USD 600.000,00');
    expect(verified).toContain('Keluar USD 350.500,00');
    expect(verified).not.toContain('selisih.pdf');
    expect(verified).not.toContain('tanpa-saldo.pdf');

    const mismatch = bucket(html, 'aria-label="Selisih: 1 berkas"');
    expect(mismatch).toContain('5 transaksi');
    expect(mismatch).toContain('selisih.pdf');
    expect(mismatch).toContain('Diharapkan Rp1.324.500,00');
    expect(mismatch).toContain('Tercatat Rp9.999.999,00');
    expect(mismatch).toContain('Selisih +Rp8.675.499,00');

    const unverified = bucket(html, 'aria-label="Belum terverifikasi: 1 berkas"');
    expect(unverified).toContain('3 transaksi');
    expect(unverified).toContain('Masuk Rp750.000,00');
    expect(unverified).toContain('Keluar Rp250.000,00');
    expect(unverified).not.toContain('Rp425.500,00');
    expect(unverified).not.toContain('USD');

    const rejected = bucket(html, 'aria-label="Ditolak: 5 berkas"');
    expect(rejected).toContain('Tidak ada transaksi dari berkas ini yang dipakai.');
    expect(rejected).not.toContain('Masuk');
    expect(rejected).not.toContain('Rp');

    for (const name of [
      'laporan-valid.pdf',
      'tahapan-usd.pdf',
      'selisih.pdf',
      'tanpa-saldo.pdf',
      'ambigu.pdf',
      'pindai.pdf',
      'terkunci.pdf',
      'bank-lain.pdf',
      'rusak.pdf',
    ]) {
      expect(html).toContain(name);
    }

    expect(html).toContain('Varian laporan ambigu');
    expect(html).toContain('PDF pindai tanpa teks');
    expect(html).toContain('Terkunci kata sandi');
    expect(html).toContain('Format laporan tidak dikenal');
    expect(html).toContain('Berkas rusak atau bukan PDF');

    expect(html).toContain('Saldo tidak cocok');
    expect(html).toContain('Saldo belum terverifikasi');
    expect(html).not.toContain('Halaman 1, 2');
    expect(html).toContain('Buka halaman 1 dari laporan-valid.pdf');
    expect(html).toContain('Buka halaman 2 dari laporan-valid.pdf');
    expect(html).toContain('Halaman sumber bisa dibuka dengan memilih ulang PDF aslinya.');
    expect(html).toContain('save-state-saved');
    expect(html).toContain('Tersimpan');
    expect(html).toContain('Tidak disimpan');
    expect((html.match(/>Hapus laporan</g) ?? []).length).toBe(9);
    expect(html).toContain('tahapan-usd.pdf');
  });

  it('menandai periode yang tidak tersedia di kartu berkas tanpa mengarang bulan', async () => {
    const [result] = await readBatch([
      pdfFile(buildTahapanStatementPdf({ period: null }), 'tanpa-periode.pdf'),
    ]);
    expect(result).toBeDefined();

    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain('Periode tidak tersedia');
    expect(html).not.toContain('November 2026');
    expect(html).toContain('0 transaksi');
    expect(html).toContain('Status berkas: Perlu ditinjau');
    expect(html).toContain('tanpa-periode.pdf');
  });

  it('menampilkan penanda periode tidak tersedia pada berkas yang tidak dapat dibaca', async () => {
    const [result] = await readBatch([pdfFile(buildImageOnlyPdf(), 'pindai.pdf')]);

    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain('Tidak ada transaksi terbaca · Periode tidak tersedia');
    expect(html).toContain('Status berkas: Ditolak');
    expect(html).toContain('PDF pindai tanpa teks');
    expect(html).toContain('Tidak disimpan');
  });

  it('menampilkan peringatan konflik PERIODE dan tidak menandai berkasnya terverifikasi', async () => {
    const [result] = await readBatch([
      pdfFile(buildTahapanStatementPdf({ periodPage2: 'NOVEMBER 2027' }), 'konflik-periode.pdf'),
    ]);

    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain('Status berkas: Perlu ditinjau');
    expect(html).not.toContain('Status berkas: Terverifikasi');
    expect(html).toContain('aria-label="Terverifikasi: 0 berkas"');
    expect(html).toContain('bertentangan dengan periode utama laporan');
    expect(html).toContain('NOVEMBER 2027');
    expect(html).not.toContain('2027-11-06');
  });

  it('menampilkan satu blok per (subrekening × mata uang) untuk Jenius format baru', async () => {
    const [result] = await readBatch([
      pdfFile(buildJeniusStatementPdf({ format: 'baru' }), 'contoh-jenius-rekening-nov-2026.pdf'),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain(
      'Jenius · Rekening · Format baru · 3 subrekening · 2 mata uang · Periode November 2026 · 13 transaksi · 4 halaman',
    );
    expect(html).not.toContain('Bank baru');
    expect(html).toContain('Status berkas: Terverifikasi');
    expect(html).toContain('2 mata uang ditampilkan di blok terpisah dan tidak dijumlahkan.');
    expect((html.match(/class="statement statement-block"/g) ?? []).length).toBe(4);

    const names = [...html.matchAll(/class="statement-name">([^<]+)</g)].map((match) => match[1]);
    expect(names).toEqual(['Rekening Utama', 'Saver', 'e-Card', 'Rekening Utama']);
    const chips = [...html.matchAll(/class="currency-chip">([^<]+)</g)].map((match) => match[1]);
    expect(chips).toEqual(['IDR', 'IDR', 'IDR', 'USD']);
    expect((html.match(/class="validation validation-ok"/g) ?? []).length).toBe(4);
    expect((html.match(/class="balance-facts"/g) ?? []).length).toBe(4);

    expect(html).toContain(
      'Mutasi Rekening Utama (IDR) dari berkas contoh-jenius-rekening-nov-2026.pdf',
    );
    expect(html).toContain('Mutasi Saver (IDR) dari berkas contoh-jenius-rekening-nov-2026.pdf');
    expect(html).toContain('Mutasi e-Card (IDR) dari berkas contoh-jenius-rekening-nov-2026.pdf');
    expect(html).toContain(
      'Mutasi Rekening Utama (USD) dari berkas contoh-jenius-rekening-nov-2026.pdf',
    );
    for (const region of [
      'Tabel mutasi Rekening Utama IDR',
      'Tabel mutasi Saver IDR',
      'Tabel mutasi e-Card IDR',
      'Tabel mutasi Rekening Utama USD',
    ]) {
      expect(html).toContain(`role="region" aria-label="${region}" tabindex="0"`);
    }

    const utamaStart = html.indexOf('aria-label="Mutasi Rekening Utama IDR"');
    expect(utamaStart).toBeGreaterThanOrEqual(0);
    const utamaHtml = html.slice(utamaStart, html.indexOf('</section>', utamaStart));
    expect(utamaHtml).toContain('Rp12.500.000,00');
    expect(utamaHtml).toContain('Rp9.840.000,00');
    expect(utamaHtml).toContain('TRANSFER KE SAVER SINTETIS LANJUTAN LINTAS HALAMAN');
    expect(utamaHtml).not.toContain('USD');
    expect(utamaHtml).not.toContain('SETORAN DARI REKENING UTAMA');

    const usdStart = html.indexOf('aria-label="Mutasi Rekening Utama USD"');
    expect(usdStart).toBeGreaterThanOrEqual(0);
    const usdHtml = html.slice(usdStart, html.indexOf('</section>', usdStart));
    expect(usdHtml).toContain('USD 100,00');
    expect(usdHtml).toContain('USD 85,00');
    expect(usdHtml).toContain('USD 25,00');
    expect(usdHtml).toContain('BIAYA LAYANAN USD');
    expect(usdHtml).not.toContain('Rp');
    expect(usdHtml).not.toContain('KOPI SINTETIS');
  });

  it('menampilkan label Format lama dan ringkasan blok yang sama untuk Jenius susunan lama', async () => {
    const [result] = await readBatch([
      pdfFile(buildJeniusStatementPdf({ format: 'lama' }), 'contoh-jenius-lama.pdf'),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain(
      'Jenius · Rekening · Format lama · 3 subrekening · 2 mata uang · Periode November 2026 · 13 transaksi · 4 halaman',
    );
    expect(html).not.toContain('Format baru');
    expect(html).not.toContain('Bank baru');
    expect(html).toContain('2 mata uang ditampilkan di blok terpisah dan tidak dijumlahkan.');
    expect((html.match(/class="statement statement-block"/g) ?? []).length).toBe(4);
    expect((html.match(/class="validation validation-ok"/g) ?? []).length).toBe(4);
    const names = [...html.matchAll(/class="statement-name">([^<]+)</g)].map((match) => match[1]);
    expect(names).toEqual(['Rekening Utama', 'Saver', 'e-Card', 'Rekening Utama']);
  });

  it('menandai validasi dan peringatan hanya pada blok Jenius yang saldonya selisih', async () => {
    const [result] = await readBatch([
      pdfFile(
        buildJeniusStatementPdf({
          format: 'baru',
          mismatch: { account: 'Saver', currency: 'IDR', closing: '4,999,000.00' },
        }),
        'jenius-saver-selisih.pdf',
      ),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain('Status berkas: Perlu ditinjau');
    expect(html).toContain('aria-label="Selisih: 1 berkas"');
    expect(html).toContain('Diharapkan Rp4.250.000,00');
    expect(html).toContain('Tercatat Rp4.999.000,00');
    expect((html.match(/class="validation validation-ok"/g) ?? []).length).toBe(3);
    expect((html.match(/class="validation validation-danger"/g) ?? []).length).toBe(1);

    const saverStart = html.indexOf('aria-label="Mutasi Saver IDR"');
    expect(saverStart).toBeGreaterThanOrEqual(0);
    const saverHtml = html.slice(saverStart, html.indexOf('</section>', saverStart));
    expect(saverHtml).toContain('Saldo tidak cocok');
    expect(saverHtml).toContain('class="warnings"');
    expect(saverHtml).toContain('Rp4.250.000,00');
    expect(saverHtml).toContain('Rp4.999.000,00');

    const utamaStart = html.indexOf('aria-label="Mutasi Rekening Utama IDR"');
    const utamaHtml = html.slice(utamaStart, html.indexOf('</section>', utamaStart));
    expect(utamaHtml).toContain('Saldo cocok');
    expect(utamaHtml).not.toContain('class="warnings"');

    const usdStart = html.indexOf('aria-label="Mutasi Rekening Utama USD"');
    const usdHtml = html.slice(usdStart, html.indexOf('</section>', usdStart));
    expect(usdHtml).toContain('Saldo cocok');
    expect(usdHtml).not.toContain('class="warnings"');
  });

  it('mempertahankan tampilan satu blok untuk BCA dengan chip mata uang dan caption lama', async () => {
    const [bca] = await readBatch([pdfFile(buildBcaStatementPdf(), 'laporan-valid.pdf')]);
    const bcaHtml = renderToStaticMarkup(
      <BatchResults entries={bca ? displayEntries([bca]) : []} />,
    );
    expect(bcaHtml).toContain('class="statement-name">Rekening Tahapan<');
    expect(bcaHtml).toContain('class="currency-chip">IDR<');
    expect(bcaHtml).toContain(
      'role="region" aria-label="Tabel mutasi rekening dari berkas laporan-valid.pdf" tabindex="0"',
    );
    expect(bcaHtml).toContain('Mutasi rekening dari berkas laporan-valid.pdf');
    expect(bcaHtml).not.toContain('class="file-note"');
    expect(bcaHtml).not.toContain('subrekening');
    expect(bcaHtml).not.toContain('mata uang ditampilkan di blok terpisah');
  });

  it('menampilkan blok kartu kredit Jenius: metadata, 4 ubin, chip jenis, tanggal belanja/pembukuan, dan nominal asal', async () => {
    const [result] = await readBatch([
      pdfFile(buildJeniusCreditCardPdf(), 'contoh-jenius-cc-nov-2026.pdf'),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain(
      'Jenius · Kartu Kredit · Format baru · Periode 26 Okt – 25 Nov 2026 · 5 transaksi · 2 halaman',
    );
    expect(html).toContain('Status berkas: Terverifikasi');
    expect(html).toContain('class="statement-name">Kartu Kredit<');
    expect(html).toContain('class="card-tail">•••• 8842<');
    expect(html).toContain('class="currency-chip">IDR<');
    expect(html).not.toContain('0000 0000');
    expect(html).not.toContain('000000000000');

    expect(html).toContain('<dt>Tanggal cetak</dt><dd>26/11/2026</dd>');
    expect(html).toContain('<dt>Jatuh tempo</dt><dd>11/12/2026</dd>');
    expect(html).toContain('<dt>Periode tagihan</dt><dd>26 Okt – 25 Nov 2026</dd>');

    expect((html.match(/class="bd-tile bd-tile-/g) ?? []).length).toBe(4);
    const labels = [...html.matchAll(/class="bd-label">([^<]+)</g)].map((match) => match[1]);
    expect(labels).toEqual(['Pembelian', 'Pelunasan', 'Bunga', 'Biaya']);
    const values = [
      ...html.matchAll(/class="bd-value">([\s\S]*?)<\/span><span class="bd-count">/g),
    ].map((match) => match[1]);
    expect(values).toEqual(['Rp352.125,00', 'Rp1.500.000,00', 'Rp45.000,00', 'Rp25.000,00']);
    const counts = [...html.matchAll(/class="bd-count">([^<]+)</g)].map((match) => match[1]);
    expect(counts).toEqual(['2 transaksi', '1 transaksi', '1 transaksi', '1 transaksi']);
    expect(html).toContain('bd-tile-repayment');
    expect(html).toContain('bd-tile-interest');
    expect(html).toContain('bd-tile-fee');

    expect(html).toContain('class="ledger-table ledger-table--card"');
    expect(html).toContain('class="validation validation-ok"');
    expect(html).not.toContain('class="warnings"');
    expect(html).toContain('Rp1.800.000,00');
    expect(html).toContain('Rp722.125,00');
    expect(html).toContain('Mutasi Kartu Kredit (IDR) dari berkas contoh-jenius-cc-nov-2026.pdf');
    expect(html).toContain('role="region" aria-label="Tabel mutasi Kartu Kredit IDR" tabindex="0"');

    const chips = [...html.matchAll(/class="kind-chip kind-([a-z]+)">([^<]+)</g)].map((match) => [
      match[1],
      match[2],
    ]);
    expect(chips).toEqual([
      ['purchase', 'Pembelian'],
      ['purchase', 'Pembelian'],
      ['repayment', 'Pelunasan'],
      ['interest', 'Bunga'],
      ['fee', 'Biaya'],
    ]);
    for (const cell of ['Jenis', 'Tanggal belanja', 'Keterangan', 'Nominal', 'Saldo', 'Sumber']) {
      expect(html).toContain(`>${cell}</th>`);
    }

    expect(html).toContain('>21/11/2026</time><span class="date-sub">Pembukuan 25/11/2026</span>');
    expect(html).toContain('>23/11/2026</time><span class="date-sub">Pembukuan 25/11/2026</span>');
    expect(html).not.toContain('Pembukuan 05/11/2026');
    expect(html).not.toContain('Pembukuan 25/11/2026</span></td><td class="cell-desc">BUNGA');
    expect(html).toContain('LANGGANAN KONTEN DIGITAL CONTOH BULANAN');
    expect(html).toContain('-Rp149.000,00');
    expect(html).toContain('-Rp203.125,00');
    expect(html).toContain('+Rp1.500.000,00');
    expect(html).toContain('-Rp45.000,00');
    expect(html).toContain('-Rp25.000,00');
    expect((html.match(/nominal-credit/g) ?? []).length).toBe(1);
    expect((html.match(/nominal-debit/g) ?? []).length).toBe(4);
    expect(html).toMatch(/Asal USD 12,50[\s\S]{0,24}kurs Rp16\.250,00/);
    expect(html).toContain('Tidak tersedia');
  });

  it('menampilkan ubin kosong, pelunasan tanpa rincian, dan nominal asal tanpa kurs', async () => {
    const [noFees] = await readBatch([
      pdfFile(buildJeniusCreditCardPdf({ noInterestFee: true }), 'kartu-tanpa-bunga-biaya.pdf'),
    ]);
    const noFeesHtml = renderToStaticMarkup(
      <BatchResults entries={noFees ? displayEntries([noFees]) : []} />,
    );
    const emptyTile = (label: string) =>
      new RegExp(
        `<span class="bd-label">${label}</span><span class="bd-value"><span class="dash" aria-label="tidak ada">—</span></span><span class="bd-count">Tidak ada transaksi</span>`,
      );
    expect(noFeesHtml).toMatch(emptyTile('Bunga'));
    expect(noFeesHtml).toMatch(emptyTile('Biaya'));
    expect(noFeesHtml).not.toMatch(emptyTile('Pembelian'));
    expect(noFeesHtml).toContain(
      '<span class="bd-label">Pelunasan</span><span class="bd-value">Rp1.500.000,00</span><span class="bd-count">1 transaksi</span>',
    );
    expect(noFeesHtml).toContain('Status berkas: Terverifikasi');

    const [repaymentOnly] = await readBatch([
      pdfFile(buildJeniusCreditCardPdf({ repaymentOnly: true }), 'kartu-pelunasan-saja.pdf'),
    ]);
    const repHtml = renderToStaticMarkup(
      <BatchResults entries={repaymentOnly ? displayEntries([repaymentOnly]) : []} />,
    );
    expect(repHtml).toContain(
      'Pelunasan tercatat tanpa rincian pembelian di berkas ini. Rincian pembelian tidak bisa ditampilkan.',
    );
    expect(repHtml).toContain('Status berkas: Perlu ditinjau');
    expect(repHtml).toContain('class="validation validation-warning"');
    expect(repHtml).toContain('class="kind-chip kind-repayment">Pelunasan<');
    expect(repHtml).toContain('+Rp1.500.000,00');
    expect(repHtml).toMatch(emptyTile('Pembelian'));
    expect(repHtml).toMatch(emptyTile('Bunga'));
    expect(repHtml).toMatch(emptyTile('Biaya'));
    expect(repHtml).toContain('1 transaksi');

    const [noRate] = await readBatch([
      pdfFile(buildJeniusCreditCardPdf({ omitRate: true }), 'kartu-tanpa-kurs.pdf'),
    ]);
    const noRateHtml = renderToStaticMarkup(
      <BatchResults entries={noRate ? displayEntries([noRate]) : []} />,
    );
    expect(noRateHtml).toMatch(/Asal USD 12,50[\s\S]{0,24}kurs tidak tersedia/);
    expect(noRateHtml).not.toContain('kurs Rp16.250,00');
  });

  it('menyembunyikan ekor kartu, saldo kosong, dan metadata kosong saat tidak tercantum', async () => {
    const [result] = await readBatch([
      pdfFile(
        buildJeniusCreditCardPdf({ hideCardTail: true, omitBalances: true, omitMetaDates: true }),
        'kartu-tanpa-meta.pdf',
      ),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).not.toContain('class="card-tail"');
    expect(html).not.toContain('••••');
    expect(html).not.toContain('0000 0000');
    expect(html).not.toContain('class="balance-facts"');
    expect(html).not.toContain('Saldo awal');
    expect(html).toContain(
      '<dt>Tanggal cetak</dt><dd><span class="missing">Tidak tersedia</span></dd>',
    );
    expect(html).toContain(
      '<dt>Jatuh tempo</dt><dd><span class="missing">Tidak tersedia</span></dd>',
    );
    expect(html).toContain('<dt>Periode tagihan</dt><dd>26 Okt – 25 Nov 2026</dd>');
    expect(html).toContain('Saldo belum terverifikasi');
    expect(html).toContain('class="card-breakdown"');
    expect(html).toContain('class="ledger-table ledger-table--card"');
  });

  it('tidak merender baris nominal asal bila nominal asal tidak ada walau kurs tersedia', () => {
    const row: Row = {
      date: '2026-11-23',
      postedDate: '2026-11-25',
      description: 'TANPA NOMINAL ASAL',
      kind: 'debit',
      entryType: 'purchase',
      amount: { minor: -14_900_000, currency: 'IDR' },
      exchangeRate: { minor: 1_625_000, currency: 'IDR' },
      pages: [1],
    };
    const statement: Statement = {
      provider: 'Jenius',
      variant: 'format-baru',
      currency: 'IDR',
      account: 'Kartu Kredit',
      billing: { statementDate: '2026-11-26', dueDate: '2026-12-11', billingCycleDay: 26 },
      period: {
        months: ['2026-10', '2026-11'],
        startDate: '2026-10-26',
        endDate: '2026-11-25',
      },
      openingBalance: { minor: 100_000, currency: 'IDR' },
      closingBalance: { minor: 15_000_000, currency: 'IDR' },
      rows: [row],
      warnings: [],
    };
    const result: ImportResult = {
      fileName: 'manual.pdf',
      status: 'ok',
      statements: [statement],
      warnings: [],
      pageCount: 1,
    };
    const html = renderToStaticMarkup(<BatchResults entries={displayEntries([result])} />);
    expect(html).not.toContain('class="cell-origin"');
    expect(html).not.toContain('kurs');
    expect(html).toContain('class="card-breakdown"');
  });

  it('menampilkan periode lintas tahun dan tanggal belanja Desember pada tagihan Januari', async () => {
    const [result] = await readBatch([
      pdfFile(buildJeniusCreditCardPdf({ rollover: true }), 'contoh-jenius-cc-jan-2026.pdf'),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain(
      'Jenius · Kartu Kredit · Format baru · Periode 26 Des 2025 – 25 Jan 2026 · 3 transaksi · 2 halaman',
    );
    expect(html).toContain('<dt>Tanggal cetak</dt><dd>26/01/2026</dd>');
    expect(html).toContain('<dt>Jatuh tempo</dt><dd>11/02/2026</dd>');
    expect(html).toContain('<dt>Periode tagihan</dt><dd>26 Des 2025 – 25 Jan 2026</dd>');
    expect(html).toContain('>28/12/2025</time><span class="date-sub">Pembukuan 29/12/2025</span>');
    expect(html).not.toContain('28/12/2026');
    expect((html.match(/class="kind-chip kind-purchase">Pembelian/g) ?? []).length).toBe(2);
    expect(html).toContain('class="kind-chip kind-repayment">Pelunasan<');
  });

  it('menampilkan dua blok dompet GoPay dengan jam, metode pembayaran, ID transaksi, dan pill Top-up', async () => {
    const [result] = await readBatch([
      pdfFile(buildGoPayStatementPdf(), 'gopay-desember-sintetis.pdf'),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain(
      'GoPay · Dompet Digital · 2 dompet · Periode Desember 2026 · 10 transaksi · 3 halaman',
    );
    expect(html).toContain('Status berkas: Terverifikasi');
    const names = [...html.matchAll(/class="statement-name">([^<]+)</g)].map((match) => match[1]);
    expect(names).toEqual(['GoPay Saldo', 'GoPay Tabungan']);
    expect((html.match(/class="currency-chip">IDR</g) ?? []).length).toBe(2);
    expect((html.match(/class="validation validation-ok"/g) ?? []).length).toBe(2);
    expect(html).not.toContain('class="file-note"');
    expect(html).toContain('Mutasi GoPay Saldo (IDR) dari berkas gopay-desember-sintetis.pdf');
    expect(html).toContain('Mutasi GoPay Tabungan (IDR) dari berkas gopay-desember-sintetis.pdf');
    expect(html).toContain(
      'role="region" aria-label="Tabel mutasi GoPay Tabungan IDR" tabindex="0"',
    );

    expect(html).not.toContain('class="warnings"');
    const topupPills = [...html.matchAll(/class="entry-tag entry-tag-topup">([^<]+)</g)].map(
      (match) => match[1],
    );
    expect(topupPills).toEqual(['Top-up', 'Top-up']);
    expect((html.match(/entry-tag entry-tag-payment">Pembayaran</g) ?? []).length).toBe(4);
    expect((html.match(/entry-tag entry-tag-interest">Bunga</g) ?? []).length).toBe(2);
    expect((html.match(/entry-tag entry-tag-tax">Pajak</g) ?? []).length).toBe(2);

    const times = [...html.matchAll(/class="time-sub">([^<]+)</g)].map((match) => match[1]);
    expect(times).toEqual([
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
    const methods = [...html.matchAll(/class="method-tag">([^<]+)</g)].map((match) => match[1]);
    expect(methods).toEqual([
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
    const ids = [...html.matchAll(/class="id-sub">ID ([^<]+)</g)].map((match) => match[1]);
    expect(ids).toEqual([
      'GP-20261202-0001',
      'GP-20261205-0002',
      'GP-20261207-0003',
      'GP-20261210-0004',
      'GP-20261220-0005',
      'GP-20261220-0006',
      'GT-20261201-0001',
      'GT-20261215-0002',
      'GT-20261231-0003',
      'GT-20261231-0004',
    ]);
    expect(html).not.toContain('GP-20261205-00 02');
    expect(html).not.toContain('GP-20261207-00 03');

    expect(html).toContain(
      '<span class="entry-tag entry-tag-topup">Top-up</span> TOP UP DARI BANK SINTETIS<span class="desc-meta"><span class="method-tag">GoPay Saldo</span><span class="id-sub">ID GP-20261205-0002</span></span>',
    );
    expect(html).toContain(
      '<span class="entry-tag entry-tag-payment">Pembayaran</span> PEMBAYARAN GOPAY LATER SINTETIS<span class="desc-meta"><span class="method-tag">GoPay Later</span><span class="id-sub">ID GP-20261207-0003</span></span>',
    );
    expect(html).toMatch(
      /<span class="entry-tag entry-tag-tax">Pajak<\/span> PAJAK BUNGA GOPAY SINTETIS/,
    );
    expect(html).not.toMatch(
      /<span class="entry-tag entry-tag-interest">Bunga<\/span> PAJAK BUNGA/,
    );
    expect(html).toContain('>12:05</span>');
    expect(html).toContain('-Rp32.000,00');
    expect(html).toContain('+Rp250.000,00');
    expect(html).toContain('Rp150.000,00');
    expect(html).toContain('Rp199.200,00');
    expect(html).toContain('Rp500.000,00');
    expect(html).toContain('Rp551.600,00');
  });

  it('menyembunyikan ID transaksi bila tidak tercetak di berkas GoPay', async () => {
    const [result] = await readBatch([
      pdfFile(buildGoPayStatementPdf({ omitOneId: true }), 'gopay-tanpa-id.pdf'),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );
    expect(html).not.toContain('ID GP-20261210-0004');
    expect((html.match(/class="id-sub">/g) ?? []).length).toBe(9);
    expect(html).toContain('ID GP-20261220-0005');
    expect(html).toContain('Status berkas: Terverifikasi');
  });

  it('menandai selisih saldo hanya pada blok GoPay Saldo yang bermasalah', async () => {
    const [result] = await readBatch([
      pdfFile(buildGoPayStatementPdf({ mismatchClosing: '999,000.00' }), 'gopay-selisih.pdf'),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain('Status berkas: Perlu ditinjau');
    expect(html).toContain('aria-label="Selisih: 1 berkas"');
    expect(html).toContain('Diharapkan Rp199.200,00');
    expect(html).toContain('Tercatat Rp999.000,00');
    expect(html).toContain('Selisih +Rp799.800,00');
    expect((html.match(/class="validation validation-danger"/g) ?? []).length).toBe(1);
    expect((html.match(/class="validation validation-ok"/g) ?? []).length).toBe(1);
    const saldoStart = html.indexOf('aria-label="Mutasi GoPay Saldo IDR"');
    expect(saldoStart).toBeGreaterThanOrEqual(0);
    const saldoHtml = html.slice(saldoStart, html.indexOf('</section>', saldoStart));
    expect(saldoHtml).toContain('Saldo tidak cocok');
    expect(saldoHtml).toContain('class="warnings"');
    expect(saldoHtml).toContain('Rp199.200,00');
    const tabunganStart = html.indexOf('aria-label="Mutasi GoPay Tabungan IDR"');
    const tabunganHtml = html.slice(tabunganStart, html.indexOf('</section>', tabunganStart));
    expect(tabunganHtml).toContain('Saldo cocok');
    expect(tabunganHtml).not.toContain('class="warnings"');
  });

  it('menampilkan penyedia SeaBank, varian, dan label jenis mutasi secara natural', async () => {
    const [result] = await readBatch([
      pdfFile(buildSeaBankStatementPdf(), 'seabank-januari-sintetis.pdf'),
    ]);
    const html = renderToStaticMarkup(
      <BatchResults entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain(
      'SeaBank · Rekening Tabungan · Periode Januari 2026 · 8 transaksi · 2 halaman',
    );
    expect(html).toContain('Status berkas: Terverifikasi');
    expect(html).toContain('Saldo cocok');
    expect(html).toContain('entry-tag entry-tag-transfer">Transfer<');
    expect(html).toContain('entry-tag entry-tag-payment">Pembayaran<');
    expect(html).toContain('entry-tag entry-tag-interest">Bunga<');
    expect(html).toContain('entry-tag entry-tag-tax">Pajak<');
    expect(html).not.toContain('entry-tag-other');
    expect(html).toContain('PEMBAYARAN BELANJA ONLINE TOKO SINTETIS CONTOH');
    expect(html).toContain('aria-label="Buka halaman 1 dari seabank-januari-sintetis.pdf"');
    expect(html).toContain('aria-label="Buka halaman 2 dari seabank-januari-sintetis.pdf"');
    expect(html).toContain('Masuk Rp515.500,00');
    expect(html).toContain('Keluar Rp453.600,00');
  });

  it('merender total batch di atas MAX_SAFE_INTEGER secara eksak tanpa RangeError', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const largeStatement: Statement = {
      provider: 'BCA',
      variant: 'rekening-tahapan',
      currency: 'IDR',
      period: { months: ['2026-11'], raw: 'NOVEMBER 2026' },
      rows: [
        {
          date: '2026-11-02',
          description: 'KREDIT BESAR SINTETIS',
          kind: 'credit',
          amount: { minor: max, currency: 'IDR' },
          pages: [1],
        },
        {
          date: '2026-11-03',
          description: 'DEBIT BESAR SINTETIS',
          kind: 'debit',
          amount: { minor: -max, currency: 'IDR' },
          pages: [1],
        },
      ],
      warnings: [],
    };
    const result: ImportResult = {
      fileName: 'besar-a.pdf',
      status: 'ok',
      statements: [largeStatement],
      warnings: [],
      pageCount: 1,
    };
    const entries: ReportEntry[] = [
      { key: 'besar-a', id: 'besar-a', result, saveState: 'saved' },
      {
        key: 'besar-b',
        id: 'besar-b',
        result: { ...result, fileName: 'besar-b.pdf' },
        saveState: 'saved',
      },
    ];

    let html = '';
    expect(() => {
      html = renderToStaticMarkup(<BatchResults entries={entries} />);
    }).not.toThrow();
    expect(html).toContain('2 berkas · 2 halaman');
    expect(html).toContain('besar-a.pdf');
    expect(html).toContain('besar-b.pdf');
    expect(html).toContain('Masuk Rp180.143.985.094.819,82');
    expect(html).toContain('Keluar Rp180.143.985.094.819,82');
    expect(html).not.toContain('RangeError');
  });

  it('menampilkan chip status simpan, catatan duplikat, dan tombol yang terkunci saat sibuk', async () => {
    const [result] = await readBatch([pdfFile(buildBcaStatementPdf(), 'contoh.pdf')]);
    const base = result ? displayEntries([result])[0] : undefined;
    expect(base).toBeDefined();
    const entry = base as ReportEntry;

    const saving = renderToStaticMarkup(
      <BatchResults entries={[{ ...entry, saveState: 'saving' }]} busy />,
    );
    expect(saving).toContain('Menyimpan…');
    expect(saving).toContain('Membaca berkas berikutnya…');

    const unsaved = renderToStaticMarkup(
      <BatchResults entries={[{ ...entry, saveState: 'unsaved', duplicate: true }]} locked />,
    );
    expect(unsaved).toContain('Belum tersimpan');
    expect(unsaved).toContain('Berkas ini sudah pernah diimpor sebelumnya.');
    expect(unsaved).not.toContain('Halaman sumber bisa dibuka dengan memilih ulang PDF aslinya.');
    expect(unsaved).toMatch(/<button[^>]*class="btn-danger-quiet card-delete"[^>]*disabled/);
    expect(unsaved).toMatch(/<button[^>]*class="source-page source-page-btn"[^>]*disabled/);
  });
});

describe('EstimatesSection (Gojek)', () => {
  const addresses = [
    'Jl. Contoh Sintetis No. 10',
    'Jl. Tujuan Sintetis No. 20',
    'Jl. Pengantaran Sintetis No. 40',
    'Blok Alamat Sintetis A/2',
  ];

  it('menampilkan seksi perkiraan terpisah dengan badge, meta, total per mata uang, dan tabel tanpa alamat', async () => {
    const [result] = await readBatch([
      pdfFile(buildGojekOrderHistoryPdf(), 'contoh-riwayat-pesanan-gojek-des-2026.pdf'),
    ]);
    const html = renderToStaticMarkup(
      <EstimatesSection entries={result ? displayEntries([result]) : []} />,
    );

    expect(html).toContain('Di luar total terverifikasi');
    expect(html).toContain('id="estimates-heading"');
    expect(html).toContain(
      'Pesanan dari riwayat Gojek yang belum punya bukti pembayaran yang cocok di laporan bank atau dompet. Nominal di sini tidak dihitung ke total terverifikasi.',
    );
    expect(html).toContain(
      'class="badge-estimate"><span aria-hidden="true">≈</span> Perkiraan</span>',
    );
    expect(html).toContain('5 pesanan · 1 laporan');
    expect(html).toMatch(/Jumlah perkiraan Rp194\.500,00 \(di luar total\s+terverifikasi\)/);
    expect(html).toContain('Alamat jemput dan tujuan tidak disimpan maupun ditampilkan.');
    expect(html).not.toContain('Terverifikasi');
    expect(html).not.toContain('class="validation');
    expect(html).not.toContain('class="result-card"');
    expect(html).toContain('class="estimate-card"');
    expect(html).toContain('Gojek · Riwayat pesanan · 5 pesanan · 2 halaman');
    expect(html).toContain('save-state-saved');
    expect(html).toContain('>Hapus laporan</button>');
    expect(html).toContain(
      'role="region" aria-label="Tabel perkiraan pesanan Gojek dari contoh-riwayat-pesanan-gojek-des-2026.pdf" tabindex="0"',
    );
    expect(html).toContain(
      'Perkiraan pesanan Gojek dari berkas contoh-riwayat-pesanan-gojek-des-2026.pdf, tidak dihitung ke total terverifikasi',
    );

    const headers = [...html.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map((m) => m[1]);
    expect(headers).toEqual(['Waktu', 'Layanan', 'Metode', 'No. pesanan', 'Total']);

    const times = [...html.matchAll(/class="estimate-time">([^<]+)</g)].map((m) => m[1]);
    expect(times).toEqual([
      '21/12/2026 · 7:42 AM',
      '21/12/2026 · 12:15 PM',
      '20/12/2026 · 8:05 PM',
      '05/12/2026 · 12:05 AM',
      '06/12/2026 · 12:10 PM',
    ]);
    const services = [...html.matchAll(/class="estimate-service">([^<]+)</g)].map((m) => m[1]);
    expect(services).toEqual(['GoRide', 'GoFood', 'GoSend', 'GoCar', 'GoRide']);
    const methods = [...html.matchAll(/class="estimate-method">([^<]+)</g)].map((m) => m[1]);
    expect(methods).toEqual(['GoPay', 'GoPay', 'Tunai', 'Kartu Kredit', 'GoPay']);
    const orders = [...html.matchAll(/class="estimate-order">([^<]+)</g)].map((m) => m[1]);
    expect(orders).toEqual([
      'ORD-20261221-0042',
      'ORD-20261221-0057',
      'ORD-20261220-0031',
      'ORD-20261205-0088',
      'ORD-20261206-0091',
    ]);
    const totals = [...html.matchAll(/class="estimate-total">([^<]+)</g)].map((m) => m[1]);
    expect(totals).toEqual([
      'Rp32.000,00',
      'Rp78.500,00',
      'Rp21.000,00',
      'Rp45.000,00',
      'Rp18.000,00',
    ]);
    expect(html).not.toContain('nominal-credit');
    expect(html).not.toContain('nominal-debit');
    for (const address of addresses) {
      expect(html).not.toContain(address);
    }
    expect(html).not.toContain('Jl. ');
    expect(html).not.toContain('Alamat Jemput');
  });

  it('menampilkan beberapa mata uang sebagai baris total terpisah dan field kosong sebagai Tidak tersedia', async () => {
    const [idr] = await readBatch([pdfFile(buildGojekOrderHistoryPdf(), 'gojek-idr.pdf')]);
    const [usd] = await readBatch([
      pdfFile(buildGojekOrderHistoryPdf({ currency: 'USD', sparseOrder: true }), 'gojek-usd.pdf'),
    ]);
    const entries = [...(idr ? displayEntries([idr]) : []), ...(usd ? displayEntries([usd]) : [])];
    const html = renderToStaticMarkup(<EstimatesSection entries={entries} />);

    expect(html).toContain('11 pesanan · 2 laporan');
    expect(html).toContain('Jumlah perkiraan Rp194.500,00 (di luar total terverifikasi)');
    expect(html).toContain('Jumlah perkiraan USD 209.500,00 (di luar total terverifikasi)');
    expect(html).not.toContain('Rp194.500,00 (di luar total terverifikasi)Jumlah perkiraan USD');
    const timeCells = [...html.matchAll(/class="estimate-time">([^<]+)</g)].map((m) => m[1]);
    expect(timeCells).toHaveLength(11);
    expect(timeCells[10]).toBe('22/12/2026');
    const rowMatch = html.match(/<tr><td class="estimate-time">22\/12\/2026<\/td>[\s\S]*?<\/tr>/);
    expect(rowMatch?.[0]).toContain('GoFood');
    expect(
      (rowMatch?.[0].match(/<span class="missing">Tidak tersedia<\/span>/g) ?? []).length,
    ).toBe(2);
  });

  it('menampilkan kartu tanpa pesanan dengan notice dan chip Tidak disimpan', async () => {
    const [result] = await readBatch([
      pdfFile(buildGojekOrderHistoryPdf({ empty: true }), 'gojek-kosong.pdf'),
    ]);
    const entry = result ? displayEntries([result])[0] : undefined;
    expect(entry).toBeDefined();
    const html = renderToStaticMarkup(<EstimateCard entry={entry as ReportEntry} />);

    expect(html).toContain('class="notice notice-muted"');
    expect(html).toContain('Berkas ini tidak berisi pesanan Gojek yang bisa ditampilkan.');
    expect(html).toContain('Gojek · Riwayat pesanan · 0 pesanan · 1 halaman');
    expect(html).toContain('Tidak disimpan');
    expect(html).not.toContain('<table');
    expect(html).toMatch(/<button[^>]*class="btn-danger-quiet card-delete"[^>]*disabled/);
  });

  it('menandai catatan duplikat dan mengunci tombol hapus saat sibuk', async () => {
    const [result] = await readBatch([pdfFile(buildGojekOrderHistoryPdf(), 'gojek.pdf')]);
    const entry = result ? displayEntries([result])[0] : undefined;
    expect(entry).toBeDefined();
    const html = renderToStaticMarkup(
      <EstimateCard entry={{ ...(entry as ReportEntry), duplicate: true }} locked />,
    );
    expect(html).toContain('Berkas ini sudah pernah diimpor sebelumnya.');
    expect(html).toMatch(/<button[^>]*class="btn-danger-quiet card-delete"[^>]*disabled/);
    expect(html).not.toContain('Alamat jemput');
    expect(html).not.toContain('Jl. ');
  });
});

describe('StoragePanel', () => {
  it('menampilkan state memuat, kosong, terisi, belum tersimpan, dan tidak tersedia', () => {
    const loading = renderToStaticMarkup(<StoragePanel {...panelProps({ status: 'loading' })} />);
    expect(loading).toContain('Data tersimpan di browser ini');
    expect(loading).toContain('Memeriksa data tersimpan…');
    expect(loading).toMatch(/<button[^>]*class="btn-danger-quiet storage-action"[^>]*disabled/);

    const empty = renderToStaticMarkup(<StoragePanel {...panelProps()} />);
    expect(empty).toContain('Belum ada data tersimpan.');
    expect(empty).toContain('Hasil impor akan tersimpan otomatis di browser ini.');
    expect(empty).toMatch(/<button[^>]*class="btn-danger-quiet storage-action"[^>]*disabled/);
    expect(empty).toContain('Rincian penyimpanan');
    expect(empty).toContain('Yang tidak disimpan: berkas PDF asli.');

    const filled = renderToStaticMarkup(
      <StoragePanel
        {...panelProps({
          persistedReports: 3,
          persistedTransactions: 412,
          unsavedReports: 2,
          lastSavedAt: '2026-12-21T07:05:00.000Z',
          hasRules: true,
        })}
      />,
    );
    expect(filled).toContain('3 laporan · 412 transaksi');
    expect(filled).toContain('2 laporan belum tersimpan');
    expect(filled).toContain('Terakhir disimpan 21/12/2026');
    expect(filled).toMatch(/<button[^>]*class="btn-danger-quiet storage-action"[^>]*>/);
    expect(filled).not.toMatch(/<button[^>]*class="btn-danger-quiet storage-action"[^>]*disabled/);

    const unavailable = renderToStaticMarkup(
      <StoragePanel {...panelProps({ status: 'unavailable' })} />,
    );
    expect(unavailable).toContain('Penyimpanan browser tidak tersedia di jendela ini.');
    expect(unavailable).toMatch(/<button[^>]*class="btn-danger-quiet storage-action"[^>]*disabled/);

    const aloneUnsaved = renderToStaticMarkup(
      <StoragePanel {...panelProps({ unsavedReports: 1 })} />,
    );
    expect(aloneUnsaved).toContain('Belum ada data tersimpan.');
    expect(aloneUnsaved).toContain('1 laporan belum tersimpan');
    expect(aloneUnsaved).toMatch(/<button[^>]*class="btn-danger-quiet storage-action"[^>]*>/);
  });
});

describe('Dialog Issue #8', () => {
  it('dialog hapus satu laporan memuat subjek, peringatan, dan aksi yang benar', () => {
    const html = renderToStaticMarkup(
      <DeleteReportDialog
        open
        fileName="laporan-contoh.pdf"
        meta="BCA · Rekening Tahapan · 5 transaksi"
        error={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(html).toContain('Hapus laporan ini?');
    expect(html).toContain('laporan-contoh.pdf');
    expect(html).toContain('BCA · Rekening Tahapan · 5 transaksi');
    expect(html).toContain('Tindakan ini tidak bisa dibatalkan.');
    expect(html).toContain('ringkasan dihitung ulang.');
    expect(html).toContain('>Batal</button>');
    expect(html).toContain('>Hapus laporan</button>');

    const withError = renderToStaticMarkup(
      <DeleteReportDialog
        open
        busy
        fileName="laporan-contoh.pdf"
        meta="BCA · Rekening Tahapan · 5 transaksi"
        error="Laporan belum terhapus. Data tidak berubah. Coba lagi."
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(withError).toContain('Laporan belum terhapus. Data tidak berubah. Coba lagi.');
    expect(withError).toContain('Menghapus…');
  });

  it('dialog hapus semua mewajibkan centang sebelum tombol destruktif aktif', () => {
    const html = renderToStaticMarkup(
      <DeleteAllDialog
        open
        reportCount={3}
        transactionCount={412}
        unsavedCount={1}
        hasRules
        error={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(html).toContain('Hapus semua data Rekon?');
    expect(html).toContain('3 laporan berisi 412 transaksi');
    expect(html).toContain('1 laporan sesi ini yang belum tersimpan');
    expect(html).toContain('Semua aturan dan koreksi yang tersimpan');
    expect(html).toContain('PDF asli di perangkat Anda tidak ikut terhapus.');
    expect(html).toContain('Saya paham, data ini tidak bisa dikembalikan');
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*class="check-input"/);
    expect(html).not.toMatch(/<input[^>]*checked/);
    expect(html).toMatch(/<button[^>]*class="btn-danger dialog-btn"[^>]*disabled/);

    const emptyDialog = renderToStaticMarkup(
      <DeleteAllDialog
        open
        reportCount={0}
        transactionCount={0}
        unsavedCount={0}
        hasRules={false}
        error={null}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(emptyDialog).not.toContain('laporan berisi');
    expect(emptyDialog).not.toContain('Semua aturan dan koreksi yang tersimpan');
  });

  it('alertdialog kuota penuh dan varian kegagalan lain memakai copy yang tepat', () => {
    const quota = renderToStaticMarkup(
      <QuotaDialog
        open
        variant="quota"
        unsavedCount={2}
        onDismiss={() => undefined}
        onRetry={() => undefined}
      />,
    );
    expect(quota).toContain('role="alertdialog"');
    expect(quota).toContain('Ruang penyimpanan browser penuh');
    expect(quota).toContain('Data yang sudah tersimpan sebelumnya tetap utuh dan tidak berubah.');
    expect(quota).toContain('2 laporan belum tersimpan.');
    expect(quota).toContain('>Mengerti</button>');
    expect(quota).toContain('>Coba simpan lagi</button>');

    const other = renderToStaticMarkup(
      <QuotaDialog
        open
        variant="other"
        unsavedCount={1}
        onDismiss={() => undefined}
        onRetry={() => undefined}
      />,
    );
    expect(other).toContain('Hasil belum tersimpan');
    expect(other).toContain('Pilih Coba simpan lagi untuk mencoba ulang.');
  });

  it('slot status dialog pilih ulang PDF merender state matched dengan pesan PK-5', () => {
    const html = renderToStaticMarkup(<PickerSlot state="matched" unreadableDetail="" />);
    expect(html).toContain('role="status"');
    expect(html).toContain('dialog-hint-matched');
    expect(html).toContain('Berkas cocok dengan laporan tersimpan.');
    expect(html).not.toContain('Berkas tidak cocok');
  });

  it('dialog pilih ulang PDF menyebut nama berkas, halaman, dan petunjuk kecocokan', () => {
    const html = renderToStaticMarkup(
      <PdfSourceDialogs
        request={{ entryKey: 'kunci-1', page: 2 }}
        report={{
          fileName: 'laporan-contoh.pdf',
          result: { fileName: 'laporan-contoh.pdf', status: 'ok', statements: [], warnings: [] },
        }}
        onCloseRequest={() => undefined}
      />,
    );
    expect(html).toContain('Pilih ulang PDF asli');
    expect(html).toContain('laporan-contoh.pdf');
    expect(html).toContain('untuk');
    expect(html).toContain('membuka halaman 2');
    expect(html).toContain('Berkas hanya dibaca di browser ini dan tidak diunggah.');
    expect(html).toContain('>Batal</button>');
    expect(html).toContain('Pilih PDF asli');
  });
});

describe('App', () => {
  it('mengunci dropzone selama data tersimpan masih dimuat', () => {
    const html = renderToStaticMarkup(<App />);
    const tag = /<button[^>]*class="dropzone"[^>]*>/.exec(html)?.[0] ?? '';
    expect(tag).toContain('disabled');
  });

  it('tidak menimpa entri di memori saat data tersimpan selesai dimuat belakangan', () => {
    const emptyResult = (fileName: string): ImportResult => ({
      fileName,
      status: 'ok',
      statements: [],
      warnings: [],
    });
    const loaded: ReportEntry = {
      key: 'lama',
      id: 'lama',
      result: emptyResult('lama.pdf'),
      saveState: 'saved',
    };
    const fresh: ReportEntry = {
      key: 'baru',
      id: 'baru',
      result: emptyResult('baru.pdf'),
      saveState: 'saved',
    };

    const merged = mergeEntriesByKey([loaded, fresh], [fresh]);
    expect(merged.map((entry) => entry.key)).toEqual(['lama', 'baru']);
    expect(merged[1]).toBe(fresh);

    const sameKey = mergeEntriesByKey([loaded], [{ ...loaded, result: emptyResult('memori.pdf') }]);
    expect(sameKey).toHaveLength(1);
    expect(sameKey[0]?.result.fileName).toBe('memori.pdf');
    expect(sameKey[0]?.key).toBe('lama');
  });

  it('memakai copy penyimpanan baru dan tidak lagi menampilkan tombol Bersihkan hasil', () => {
    const html = renderToStaticMarkup(<App />);

    expect(html).toContain('Tersimpan di browser ini');
    expect(html).toContain('Data tersimpan di browser ini');
    expect(html).toContain('Memeriksa data tersimpan…');
    expect(html).toContain(
      'Hasil impor tersimpan otomatis di browser ini dan bisa dihapus kapan saja.',
    );
    expect(html).toContain('Data tersimpan di browser ini sampai Anda menghapusnya.');
    expect(html).toContain('id="results-live"');
    expect(html).not.toContain('Bersihkan hasil');
    expect(html).not.toContain('Tanpa data tersimpan');
    expect(html).not.toContain('menghapus hasil');
    expect(html).not.toContain('Penyimpanan browser tidak tersedia');
  });
});

// Pastikan ResultCard juga dapat dirender mandiri dengan data tersimpan.
describe('ResultCard', () => {
  it('tetap merender blok 0-baris yang punya saldo/peringatan dan menyelaraskan hitungan mata uang', () => {
    const active: Statement = {
      provider: 'Jenius',
      variant: 'format-baru',
      currency: 'IDR',
      account: 'Rekening Utama',
      openingBalance: money(100_000, 'IDR'),
      closingBalance: money(150_000, 'IDR'),
      rows: [
        {
          date: '2026-11-02',
          description: 'SETORAN SINTETIS',
          kind: 'credit',
          amount: money(50_000, 'IDR'),
          balance: money(150_000, 'IDR'),
          pages: [1],
        },
      ],
      warnings: [],
    };
    const idle: Statement = {
      provider: 'Jenius',
      variant: 'format-baru',
      currency: 'USD',
      account: 'Saver',
      openingBalance: money(5_000, 'USD'),
      closingBalance: money(5_000, 'USD'),
      rows: [],
      warnings: [
        {
          code: 'unparsed-line',
          message: 'Catatan sintetis untuk blok pasif.',
          severity: 'warning',
          page: 2,
        },
      ],
    };
    const result: ImportResult = {
      fileName: 'jenius-pasif.pdf',
      status: 'warning',
      statements: [active, idle],
      warnings: [
        {
          code: 'unparsed-line',
          message: 'Catatan sintetis untuk blok pasif.',
          severity: 'warning',
          page: 2,
        },
      ],
      pageCount: 2,
    };
    const entry: ReportEntry = {
      key: 'jenius-pasif',
      id: 'jenius-pasif',
      result,
      saveState: 'saved',
    };

    const html = renderToStaticMarkup(<ResultCard entry={entry} />);
    expect((html.match(/class="statement statement-block"/g) ?? []).length).toBe(2);
    expect(html).toContain('2 mata uang ditampilkan di blok terpisah dan tidak dijumlahkan.');
    const chips = [...html.matchAll(/class="currency-chip">([^<]+)</g)].map((match) => match[1]);
    expect(chips).toEqual(['IDR', 'USD']);

    const saverStart = html.indexOf('aria-label="Mutasi Saver USD"');
    expect(saverStart).toBeGreaterThanOrEqual(0);
    const saverHtml = html.slice(saverStart, html.indexOf('</section>', saverStart));
    expect(saverHtml).toContain('Saldo awal');
    expect(saverHtml).toContain('USD 50,00');
    expect(saverHtml).toContain('Saldo akhir');
    expect(saverHtml).toContain('Catatan sintetis untuk blok pasif.');
    expect(saverHtml).not.toContain('ledger-table');

    const emptyExtra: Statement = {
      provider: 'Jenius',
      variant: 'format-baru',
      currency: 'EUR',
      account: 'Kosong',
      rows: [],
      warnings: [],
    };
    const withoutEmpty = renderToStaticMarkup(
      <ResultCard
        entry={{
          ...entry,
          result: { ...result, statements: [active, emptyExtra] },
        }}
      />,
    );
    expect((withoutEmpty.match(/class="statement statement-block"/g) ?? []).length).toBe(1);
    expect(withoutEmpty).not.toContain('class="file-note"');
    expect(withoutEmpty).toContain('class="currency-chip">IDR<');
    expect(withoutEmpty).not.toContain('currency-chip">EUR');
  });

  it('merender laporan tersimpan tanpa handler sebagai tombol nonaktif', async () => {
    const [result] = await readBatch([pdfFile(buildBcaStatementPdf(), 'mandiri.pdf')]);
    const entry = result ? displayEntries([result])[0] : undefined;
    expect(entry).toBeDefined();
    const html = renderToStaticMarkup(<ResultCard entry={entry as ReportEntry} />);
    expect(html).toContain('data-save-state="saved"');
    expect(html).toMatch(/<button[^>]*class="btn-danger-quiet card-delete"[^>]*disabled/);
    expect(html).toMatch(/<button[^>]*class="source-page source-page-btn"[^>]*disabled/);
  });
});
