import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { BatchResults } from '../src/App';
import { readBatch } from '../src/import';
import type { ImportResult, Statement } from '../src/model';
import {
  buildBcaStatementPdf,
  buildForeignBankPdf,
  buildImageOnlyPdf,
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

async function mixedBatch() {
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

describe('BatchResults', () => {
  it('menampilkan periode, status, dan ringkasan per status serta mata uang secara terpisah', async () => {
    const results = await mixedBatch();
    const html = renderToStaticMarkup(<BatchResults results={results} />);

    expect(html).toContain('9 berkas · 12 halaman');
    expect(html).toContain(
      'BCA · Rekening Tahapan · Periode Januari 2026 · 5 transaksi · 2 halaman',
    );
    expect(html).toContain(
      'BCA · Rekening Tahapan · Periode November 2026 · 6 transaksi · 2 halaman',
    );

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
    expect(html).toContain('Halaman 1, 2');
    expect(html).toContain('tahapan-usd.pdf');
  });

  it('menandai periode yang tidak tersedia di kartu berkas tanpa mengarang bulan', async () => {
    const [result] = await readBatch([
      pdfFile(buildTahapanStatementPdf({ period: null }), 'tanpa-periode.pdf'),
    ]);
    expect(result).toBeDefined();

    const html = renderToStaticMarkup(<BatchResults results={result ? [result] : []} />);

    expect(html).toContain('Periode tidak tersedia');
    expect(html).not.toContain('November 2026');
    expect(html).toContain('0 transaksi');
    expect(html).toContain('Status berkas: Perlu ditinjau');
    expect(html).toContain('tanpa-periode.pdf');
  });

  it('menampilkan penanda periode tidak tersedia pada berkas yang tidak dapat dibaca', async () => {
    const [result] = await readBatch([pdfFile(buildImageOnlyPdf(), 'pindai.pdf')]);

    const html = renderToStaticMarkup(<BatchResults results={result ? [result] : []} />);

    expect(html).toContain('Tidak ada transaksi terbaca · Periode tidak tersedia');
    expect(html).toContain('Status berkas: Ditolak');
    expect(html).toContain('PDF pindai tanpa teks');
  });

  it('menampilkan peringatan konflik PERIODE dan tidak menandai berkasnya terverifikasi', async () => {
    const [result] = await readBatch([
      pdfFile(buildTahapanStatementPdf({ periodPage2: 'NOVEMBER 2027' }), 'konflik-periode.pdf'),
    ]);

    const html = renderToStaticMarkup(<BatchResults results={result ? [result] : []} />);

    expect(html).toContain('Status berkas: Perlu ditinjau');
    expect(html).not.toContain('Status berkas: Terverifikasi');
    expect(html).toContain('aria-label="Terverifikasi: 0 berkas"');
    expect(html).toContain('bertentangan dengan periode utama laporan');
    expect(html).toContain('NOVEMBER 2027');
    expect(html).not.toContain('2027-11-06');
  });

  it('menampilkan penyedia SeaBank, varian, dan label jenis mutasi secara natural', async () => {
    const [result] = await readBatch([
      pdfFile(buildSeaBankStatementPdf(), 'seabank-januari-sintetis.pdf'),
    ]);
    const html = renderToStaticMarkup(<BatchResults results={result ? [result] : []} />);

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
    expect(html).toContain('Halaman 1, 2');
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
    const results: ImportResult[] = [
      {
        fileName: 'besar-a.pdf',
        status: 'ok',
        statements: [largeStatement],
        warnings: [],
        pageCount: 1,
      },
      {
        fileName: 'besar-b.pdf',
        status: 'ok',
        statements: [largeStatement],
        warnings: [],
        pageCount: 1,
      },
    ];

    let html = '';
    expect(() => {
      html = renderToStaticMarkup(<BatchResults results={results} />);
    }).not.toThrow();
    expect(html).toContain('2 berkas · 2 halaman');
    expect(html).toContain('besar-a.pdf');
    expect(html).toContain('besar-b.pdf');
    expect(html).toContain('Masuk Rp180.143.985.094.819,82');
    expect(html).toContain('Keluar Rp180.143.985.094.819,82');
    expect(html).not.toContain('RangeError');
  });
});
