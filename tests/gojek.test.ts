import { describe, expect, it } from 'vitest';

import { goPayAdapter } from '../src/adapters/gopay';
import { gojekAdapter, isGojekOrderHistory, parseGojek } from '../src/adapters/gojek';
import { selectAdapter } from '../src/adapters/registry';
import { readBatch } from '../src/import';
import type { Page } from '../src/model';
import { extractPdfPages } from '../src/pdf';
import { formatOrderTime, isEstimateResult } from '../src/summary';
import { validate } from '../src/validate';
import {
  buildBcaStatementPdf,
  buildGoPayStatementPdf,
  buildGojekOrderHistoryPdf,
  buildJeniusCreditCardPdf,
  buildJeniusStatementPdf,
  buildSeaBankStatementPdf,
} from './support/pdf-fixture.mjs';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function pdfFile(bytes: Uint8Array, name: string): File {
  return new File([toArrayBuffer(bytes)], name, { type: 'application/pdf' });
}

async function pagesOf(bytes: Uint8Array): Promise<Page[]> {
  return extractPdfPages(toArrayBuffer(bytes));
}

function pageText(pages: Page[]): string {
  return pages.map((page) => page.lines.map((line) => line.text).join('\n')).join('\n');
}

async function readGojek(options = {}, name = 'riwayat-pesanan-gojek-sintetis.pdf') {
  const [result] = await readBatch([pdfFile(buildGojekOrderHistoryPdf(options), name)]);
  return result;
}

const SYNTHETIC_ADDRESSES = [
  'Jl. Contoh Sintetis No. 10',
  'Jl. Tujuan Sintetis No. 20',
  'Jl. Pengantaran Sintetis No. 40',
  'Blok Alamat Sintetis A/2',
];

describe('Adapter Gojek (riwayat pesanan)', () => {
  it('membaca riwayat pesanan Gojek dari isi sebagai Statement perkiraan terpisah', async () => {
    const result = await readGojek({}, 'dokumen-apa-saja.pdf');
    const statement = result?.statements[0];

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(result?.pageCount).toBe(2);
    expect(result?.statements).toHaveLength(1);
    expect(statement).toMatchObject({
      provider: 'Gojek',
      variant: 'riwayat-pesanan',
      currency: 'IDR',
      kind: 'estimate',
    });
    expect(statement?.period).toEqual({ months: ['2026-12'], raw: '01/12/2026 - 31/12/2026' });
    expect(statement?.rows).toHaveLength(5);
    expect(statement ? validate(statement) : []).toEqual([]);
    expect(result ? isEstimateResult(result) : false).toBe(true);
  });

  it('mengekstrak nomor pesanan, tanggal, jam AM/PM, layanan, metode, keterangan, dan total', async () => {
    const result = await readGojek();
    const rows = result?.statements[0]?.rows ?? [];

    expect(
      rows.map((row) => [
        row.date,
        row.time,
        row.service,
        row.paymentMethod,
        row.externalId,
        row.description,
        row.kind,
        row.amount,
        row.pages,
      ]),
    ).toEqual([
      [
        '2026-12-21',
        '07:42',
        'GoRide',
        'GoPay',
        'ORD-20261221-0042',
        'Perjalanan GoRide',
        'debit',
        { minor: -3_200_000, currency: 'IDR' },
        [1],
      ],
      [
        '2026-12-21',
        '12:15',
        'GoFood',
        'GoPay',
        'ORD-20261221-0057',
        'Warung Sintetis Contoh',
        'debit',
        { minor: -7_850_000, currency: 'IDR' },
        [1],
      ],
      [
        '2026-12-20',
        '20:05',
        'GoSend',
        'Tunai',
        'ORD-20261220-0031',
        'Kirim Paket Sintetis',
        'debit',
        { minor: -2_100_000, currency: 'IDR' },
        [1, 2],
      ],
      [
        '2026-12-05',
        '00:05',
        'GoCar',
        'Kartu Kredit',
        'ORD-20261205-0088',
        'GoCar Sintetis',
        'debit',
        { minor: -4_500_000, currency: 'IDR' },
        [2],
      ],
      [
        '2026-12-06',
        '12:10',
        'GoRide',
        'GoPay',
        'ORD-20261206-0091',
        'GoRide Sintetis Kedua',
        'debit',
        { minor: -1_800_000, currency: 'IDR' },
        [2],
      ],
    ]);
    expect(rows.every((row) => row.entryType === 'payment')).toBe(true);
    expect(rows.every((row) => row.balance === undefined)).toBe(true);
    expect(rows.every((row) => row.amount.currency === 'IDR')).toBe(true);
  });

  it('membuang semua baris alamat jemput/tujuan/pengantaran dari data meski ada di PDF sumber', async () => {
    const bytes = buildGojekOrderHistoryPdf();
    const pages = await pagesOf(bytes);
    const inputText = pageText(pages);
    for (const address of SYNTHETIC_ADDRESSES) {
      expect(inputText).toContain(address);
    }

    const result = await readGojek();
    const serialized = JSON.stringify(result);
    for (const address of SYNTHETIC_ADDRESSES) {
      expect(serialized).not.toContain(address);
    }
    expect(serialized).not.toContain('Alamat Jemput');
    expect(serialized).not.toContain('Alamat Tujuan');
    expect(serialized).not.toContain('Alamat Pengantaran');
    expect(serialized).not.toContain('Jl. ');
    expect(serialized).not.toContain('%PDF');
    for (const row of result?.statements[0]?.rows ?? []) {
      for (const key of Object.keys(row)) {
        expect(key).not.toMatch(/alamat|address|pickup|dropoff|destination/i);
      }
      for (const address of SYNTHETIC_ADDRESSES) {
        expect(row.description).not.toContain(address);
      }
      expect(row.description).not.toContain('Jl. ');
    }
    for (const statement of result?.statements ?? []) {
      expect(JSON.stringify(statement)).not.toContain('Jl. ');
    }
  });

  it('memulihkan nomor pesanan yang terpotong lintas baris dan lintas halaman', async () => {
    const result = await readGojek();
    const rows = result?.statements[0]?.rows ?? [];

    expect(rows[0]?.externalId).toBe('ORD-20261221-0042');
    expect(rows[0]?.pages).toEqual([1]);
    expect(rows[2]?.externalId).toBe('ORD-20261220-0031');
    expect(rows[2]?.pages).toEqual([1, 2]);
    expect(JSON.stringify(rows[0])).not.toContain('ORD-20261221- 0042');
    expect(JSON.stringify(rows[2])).not.toContain('ORD-20261220- 0031');
    for (const row of rows) {
      expect(row.externalId).toMatch(/^ORD-\d{8}-\d{4}$/);
      expect(row.externalId).not.toMatch(/\s/);
    }
  });

  it('memulihkan nomor pesanan terpotong tanpa tanda hubung selama fragmen baris mirip ID', async () => {
    const result = await readGojek(
      { numberSplitWithoutHyphen: true },
      'gojek-nomor-tanpa-strip.pdf',
    );
    const rows = result?.statements[0]?.rows ?? [];

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({
      externalId: 'ORD-20261221-0042',
      date: '2026-12-21',
      time: '07:42',
      description: 'Perjalanan GoRide',
    });
    expect(rows[1]?.externalId).toBe('ORD-20261221-0057');
    expect(rows.every((row) => /^ORD-\d{8}-\d{4}$/.test(row.externalId ?? ''))).toBe(true);
  });

  it('memfinalisasi pesanan saat No. Pesanan baru muncul walau tanpa pemisah PESANAN n', async () => {
    const result = await readGojek(
      { omitOrderSeparators: true, numberSplitWithoutHyphen: true },
      'gojek-tanpa-pemisah.pdf',
    );
    const rows = result?.statements[0]?.rows ?? [];

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(rows.map((row) => row.externalId)).toEqual([
      'ORD-20261221-0042',
      'ORD-20261221-0057',
      'ORD-20261220-0031',
      'ORD-20261205-0088',
      'ORD-20261206-0091',
    ]);
    expect(rows.map((row) => row.description)).toEqual([
      'Perjalanan GoRide',
      'Warung Sintetis Contoh',
      'Kirim Paket Sintetis',
      'GoCar Sintetis',
      'GoRide Sintetis Kedua',
    ]);
    expect(rows[2]?.pages).toEqual([1, 2]);
  });

  it('mempertahankan dan menampilkan zona WIB/WITA/WIT hanya bila tercantum', async () => {
    for (const [input, expected] of [
      ['WIB', 'WIB'],
      ['wita', 'WITA'],
      ['Wit', 'WIT'],
    ] as const) {
      const result = await readGojek({ timeZone: input }, `gojek-zona-${expected}.pdf`);
      const rows = result?.statements[0]?.rows ?? [];
      expect(result?.status).toBe('ok');
      expect(result?.warnings).toEqual([]);
      expect(rows.map((row) => row.time)).toEqual([
        `07:42 ${expected}`,
        `12:15 ${expected}`,
        `20:05 ${expected}`,
        `00:05 ${expected}`,
        `12:10 ${expected}`,
      ]);
      expect(formatOrderTime(rows[0]?.date ?? '', rows[0]?.time)).toBe(
        `21/12/2026 · 7:42 AM ${expected}`,
      );
    }

    const plain = await readGojek();
    const plainRows = plain?.statements[0]?.rows ?? [];
    expect(plainRows[0]?.time).toBe('07:42');
    expect(formatOrderTime(plainRows[0]?.date ?? '', plainRows[0]?.time)).toBe(
      '21/12/2026 · 7:42 AM',
    );
  });

  it('mengabaikan header berulang dan baris ringkasan sehingga tidak menjadi pesanan ganda', async () => {
    const result = await readGojek();
    const rows = result?.statements[0]?.rows ?? [];

    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.description).not.toMatch(/RIWAYAT PESANAN|Halaman|JUMLAH PESANAN|TOTAL PESANAN/i);
    }
    expect(rows.some((row) => row.externalId === 'ORD-20261221-0057')).toBe(true);
    expect(rows.filter((row) => row.date === '2026-12-21')).toHaveLength(2);
    expect(rows.filter((row) => row.description === 'Kirim Paket Sintetis')).toHaveLength(1);
  });

  it('membandingkan JUMLAH PESANAN dan TOTAL PESANAN ringkasan dengan baris terbaca', async () => {
    const countMismatch = await readGojek({ mismatchCount: '7' }, 'gojek-jumlah-selisih.pdf');
    expect(countMismatch?.status).toBe('warning');
    expect(countMismatch?.statements[0]?.rows).toHaveLength(5);
    expect(countMismatch?.warnings).toHaveLength(1);
    expect(countMismatch?.warnings[0]?.code).toBe('count-mismatch');
    expect(countMismatch?.warnings[0]?.message).toContain('7');
    expect(countMismatch?.warnings[0]?.message).toContain('5');
    const countStatement = countMismatch?.statements[0];
    expect(countStatement ? validate(countStatement) : []).toEqual([]);

    const totalMismatch = await readGojek(
      { mismatchTotal: '999,000.00' },
      'gojek-total-selisih.pdf',
    );
    expect(totalMismatch?.status).toBe('warning');
    expect(totalMismatch?.statements[0]?.rows).toHaveLength(5);
    expect(totalMismatch?.warnings).toHaveLength(1);
    expect(totalMismatch?.warnings[0]).toMatchObject({
      code: 'total-mismatch',
      expected: { minor: 19_450_000, currency: 'IDR' },
      actual: { minor: 99_900_000, currency: 'IDR' },
      difference: { minor: 80_450_000, currency: 'IDR' },
    });
    expect(totalMismatch?.warnings[0]?.message).toContain('Rp194.500,00');
    expect(totalMismatch?.warnings[0]?.message).toContain('Rp999.000,00');
  });

  it('tetap menghasilkan Statement perkiraan kosong tanpa peringatan saldo rekening', async () => {
    const result = await readGojek({ empty: true }, 'gojek-kosong.pdf');
    const statement = result?.statements[0];

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(result?.pageCount).toBe(1);
    expect(statement).toMatchObject({
      provider: 'Gojek',
      variant: 'riwayat-pesanan',
      currency: 'IDR',
      kind: 'estimate',
      rows: [],
      warnings: [],
    });
    expect(result ? isEstimateResult(result) : false).toBe(true);
    expect(statement ? validate(statement) : []).toEqual([]);
  });

  it('membiarkan field opsional kosong dan tanggal tanpa jam tetap terbaca', async () => {
    const result = await readGojek({ sparseOrder: true }, 'gojek-tanpa-metode.pdf');
    const rows = result?.statements[0]?.rows ?? [];

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(rows).toHaveLength(6);
    const sparse = rows[5];
    expect(sparse).toMatchObject({
      date: '2026-12-22',
      service: 'GoFood',
      description: 'Tanpa Metode',
      kind: 'debit',
      amount: { minor: -1_500_000, currency: 'IDR' },
      pages: [2],
    });
    expect(sparse?.time).toBeUndefined();
    expect(sparse?.paymentMethod).toBeUndefined();
    expect(sparse?.externalId).toBeUndefined();
    expect(rows.slice(0, 5).every((row) => row.time !== undefined)).toBe(true);
  });

  it('memakai mata uang dari header berkas untuk nominal dan perbandingan total', async () => {
    const result = await readGojek({ currency: 'USD' }, 'gojek-usd.pdf');
    const statement = result?.statements[0];

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(statement?.currency).toBe('USD');
    expect(statement?.rows).toHaveLength(5);
    expect(statement?.rows[0]?.amount).toEqual({ minor: -3_200_000, currency: 'USD' });
    expect(statement?.rows.every((row) => row.amount.currency === 'USD')).toBe(true);
  });

  it('mendeteksi Gojek dari isi tanpa bentrok dengan GoPay maupun bank lain', async () => {
    const gojekBytes = buildGojekOrderHistoryPdf();
    const gojekPages = await pagesOf(gojekBytes);
    const goPayPages = await pagesOf(buildGoPayStatementPdf());

    expect(isGojekOrderHistory(gojekPages)).toBe(true);
    expect(isGojekOrderHistory(goPayPages)).toBe(false);
    expect(isGojekOrderHistory(await pagesOf(buildBcaStatementPdf()))).toBe(false);
    expect(isGojekOrderHistory(await pagesOf(buildSeaBankStatementPdf()))).toBe(false);
    expect(isGojekOrderHistory(await pagesOf(buildJeniusStatementPdf({ format: 'lama' })))).toBe(
      false,
    );
    expect(isGojekOrderHistory(await pagesOf(buildJeniusStatementPdf({ format: 'baru' })))).toBe(
      false,
    );
    expect(isGojekOrderHistory(await pagesOf(buildJeniusCreditCardPdf()))).toBe(false);

    expect(gojekAdapter.id).toBe('gojek-riwayat-pesanan');
    expect(gojekAdapter.label).toBe('Gojek');
    expect(parseGojek(gojekPages)).toHaveLength(1);
    expect(parseGojek(goPayPages)).toEqual([]);
    expect(selectAdapter([goPayAdapter, gojekAdapter], gojekPages)).toEqual({
      status: 'matched',
      adapter: gojekAdapter,
      variant: 'riwayat-pesanan',
    });
    expect(selectAdapter([goPayAdapter, gojekAdapter], goPayPages)).toEqual({
      status: 'matched',
      adapter: goPayAdapter,
      variant: 'dompet-digital',
    });

    const results = await readBatch([
      pdfFile(gojekBytes, 'gopay-desember-2026.pdf'),
      pdfFile(buildGoPayStatementPdf(), 'riwayat-pesanan-gojek.pdf'),
      pdfFile(buildBcaStatementPdf(), 'gojek-pesanan.pdf'),
    ]);
    expect(results.map((result) => result.status)).toEqual(['ok', 'ok', 'ok']);
    expect(results[0]?.statements[0]).toMatchObject({
      provider: 'Gojek',
      variant: 'riwayat-pesanan',
      kind: 'estimate',
    });
    expect(results[1]?.statements[0]?.provider).toBe('GoPay');
    expect(results[2]?.statements[0]?.provider).toBe('BCA');
    expect(isEstimateResult(results[0]!)).toBe(true);
    expect(isEstimateResult(results[1]!)).toBe(false);
    expect(isEstimateResult(results[2]!)).toBe(false);
  });
});
