import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { computeFileFingerprint, readBatch } from '../src/import';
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
  buildPdf,
  buildSeaBankStatementPdf,
  buildTahapanStatementPdf,
} from './support/pdf-fixture.mjs';

function pdfFile(bytes: Uint8Array, name: string): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], name, { type: 'application/pdf' });
}

function corruptPdf(): File {
  return pdfFile(
    new TextEncoder().encode('ini bukan dokumen PDF, hanya teks sintetis'),
    'rusak.pdf',
  );
}

function containsBinary(value: unknown): boolean {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Blob)
    return true;
  if (Array.isArray(value)) return value.some(containsBinary);
  if (value && typeof value === 'object') return Object.values(value).some(containsBinary);
  return false;
}

describe('readBatch', () => {
  it('memproses satu berkas PDF teks BCA yang namanya diubah bebas berdasarkan isi', async () => {
    const file = pdfFile(buildBcaStatementPdf(), 'laporan-apa-saja.pdf');

    const [result] = await readBatch([file]);

    expect(result).toBeDefined();
    expect(result?.fileName).toBe('laporan-apa-saja.pdf');
    expect(result?.status).toBe('ok');
    expect(result?.pageCount).toBe(2);
    expect(result?.warnings).toEqual([]);
    expect(result?.statements).toHaveLength(1);
    const statement = result?.statements[0];
    expect(statement?.provider).toBe('BCA');
    expect(statement?.rows).toHaveLength(5);
    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(132450000);
    expect(statement?.rows.map((row) => row.amount.minor)).toEqual([
      -25000000, -10000000, 50000000, -7550000, 25000000,
    ]);
    const lintasHalaman = statement?.rows[3];
    expect(lintasHalaman).toMatchObject({
      date: '2026-01-05',
      description: 'TRSF E-BANKING DB 0501/WS0003 KETERANGAN LANJUTAN LINTAS HALAMAN',
      kind: 'debit',
      amount: { minor: -7550000, currency: 'IDR' },
      balance: { minor: 107450000, currency: 'IDR' },
      pages: [1, 2],
    });
    expect(statement?.rows[0]).toMatchObject({ date: '2026-01-02', pages: [1] });
    expect(statement?.rows[4]).toMatchObject({ date: '2026-01-06', pages: [2] });
  });

  it('membaca PDF nyata varian REKENING TAHAPAN DD/MM dengan MUTASI DB/kredit, CBG, dan footer ringkasan', async () => {
    const file = pdfFile(buildTahapanStatementPdf(), 'tahapan-november-2026-sintetis.pdf');

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('ok');
    expect(result?.pageCount).toBe(2);
    expect(result?.warnings).toEqual([]);
    const statement = result?.statements[0];
    expect(statement?.provider).toBe('BCA');
    expect(statement?.variant).toBe('rekening-tahapan');
    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(124950000);
    expect(statement?.totals).toEqual({
      credit: { minor: 60000000, currency: 'IDR' },
      debit: { minor: 35050000, currency: 'IDR' },
      transactionCount: 6,
    });
    expect(statement?.rows.map((row) => [row.date, row.kind, row.amount.minor, row.pages])).toEqual(
      [
        ['2026-11-02', 'debit', -25000000, [1]],
        ['2026-11-03', 'debit', -1500000, [1]],
        ['2026-11-04', 'credit', 50000000, [1]],
        ['2026-11-05', 'debit', -7550000, [1, 2]],
        ['2026-11-06', 'credit', 10000000, [2]],
        ['2026-11-07', 'debit', -1000000, [2]],
      ],
    );
    expect(statement?.rows[0]?.description).toBe('TRSF E-BANKING DB 0201/WS0001 REF 123456');
    expect(statement?.rows[3]?.description).toBe(
      'TRSF E-BANKING DB 0501/WS0002 TANGGAL :06/11 KETERANGAN LANJUTAN LINTAS HALAMAN',
    );
  });

  it('menandai total footer varian REKENING TAHAPAN yang tidak cocok sebagai peringatan', async () => {
    const file = pdfFile(
      buildTahapanStatementPdf({ footer: { credit: '999,000.00', count: 9 } }),
      'tahapan-total-salah.pdf',
    );

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toHaveLength(6);
    const codes = result?.warnings.map((warning) => warning.code) ?? [];
    expect(codes).toContain('total-mismatch');
    expect(codes).toContain('count-mismatch');
    const creditWarning = result?.warnings.find(
      (warning) => warning.code === 'total-mismatch' && warning.message.includes('credit'),
    );
    expect(creditWarning?.message).toContain('Rp999.000,00');
    expect(creditWarning?.message).toContain('Rp600.000,00');
  });

  it('menolak menebak tahun saat PERIODE tidak ada pada varian REKENING TAHAPAN', async () => {
    const file = pdfFile(buildTahapanStatementPdf({ period: null }), 'tahapan-tanpa-periode.pdf');

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toEqual([]);
    const codes = result?.warnings.map((warning) => warning.code) ?? [];
    expect(codes).toContain('period-missing');
    expect(codes).toContain('no-transactions');
    expect(codes).not.toContain('balance-mismatch');
  });

  it('memverifikasi total footer varian REKENING TAHAPAN walau saldo baris tidak tersedia', async () => {
    const file = pdfFile(
      buildTahapanStatementPdf({ omitBalances: true }),
      'tahapan-tanpa-saldo.pdf',
    );

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toHaveLength(6);
    expect(result?.statements[0]?.openingBalance).toBeUndefined();
    expect(result?.statements[0]?.closingBalance).toBeUndefined();
    expect(result?.warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
  });

  it('melanjutkan batch walau ada file terkunci, pindai, format asing, dan rusak', async () => {
    const valid = pdfFile(buildBcaStatementPdf(), 'valid.pdf');
    const locked = pdfFile(
      buildBcaStatementPdf({ encrypt: { userPassword: 'sandi-sintetis' } }),
      'terkunci.pdf',
    );
    const scan = pdfFile(buildImageOnlyPdf(), 'pindai.pdf');
    const asing = pdfFile(buildForeignBankPdf(), 'bank-lain.pdf');
    const rusak = corruptPdf();

    const results = await readBatch([valid, locked, scan, asing, rusak]);

    expect(results.map((result) => result.status)).toEqual([
      'ok',
      'locked',
      'scan',
      'unknown',
      'invalid',
    ]);
    expect(results.map((result) => result.fileName)).toEqual([
      'valid.pdf',
      'terkunci.pdf',
      'pindai.pdf',
      'bank-lain.pdf',
      'rusak.pdf',
    ]);
    expect(results[0]?.statements[0]?.rows).toHaveLength(5);

    const lockedResult = results[1];
    expect(lockedResult?.statements).toEqual([]);
    expect(lockedResult?.warnings[0]?.code).toBe('encrypted-pdf');
    expect(lockedResult?.warnings[0]?.message.toLowerCase()).toContain('password-protected');

    const scanResult = results[2];
    expect(scanResult?.statements).toEqual([]);
    expect(scanResult?.warnings[0]?.code).toBe('scanned-pdf');
    expect(scanResult?.warnings[0]?.message.toLowerCase()).toContain('scanned');

    const unknownResult = results[3];
    expect(unknownResult?.statements).toEqual([]);
    expect(unknownResult?.warnings[0]?.code).toBe('unknown-format');

    const invalidResult = results[4];
    expect(invalidResult?.statements).toEqual([]);
    expect(invalidResult?.warnings[0]?.code).toBe('invalid-pdf');
  });

  it('menangani PDF rusak yang memiliki header PDF tetapi isinya terpotong', async () => {
    const terpotong = pdfFile(
      new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Type /Catalog'),
      'terpotong.pdf',
    );

    const [result] = await readBatch([terpotong]);

    expect(result?.status).toBe('invalid');
    expect(result?.statements).toEqual([]);
    expect(result?.warnings[0]?.code).toBe('invalid-pdf');
  });

  it('tetap memproses file valid setelah file rusak di urutan pertama', async () => {
    const results = await readBatch([corruptPdf(), pdfFile(buildBcaStatementPdf(), 'valid.pdf')]);

    expect(results.map((result) => result.status)).toEqual(['invalid', 'ok']);
    expect(results[1]?.statements[0]?.rows).toHaveLength(5);
  });

  it('menangani berkas kosong, PDF tanpa penanda laporan BCA, dan nama non-PDF dari isi', async () => {
    const kosong = new File([], 'kosong.pdf', { type: 'application/pdf' });
    const suratBca = pdfFile(
      buildPdf([
        {
          runs: [
            { text: 'PT BANK CENTRAL ASIA Tbk', x: 40, y: 40 },
            { text: 'SURAT KETERANGAN SINTETIS', x: 40, y: 60 },
            { text: 'Bukan laporan rekening, tanpa tabel mutasi.', x: 40, y: 76 },
          ],
        },
      ]),
      'surat.pdf',
    );
    const teksPdf = pdfFile(buildBcaStatementPdf(), 'laporan.txt');

    const results = await readBatch([kosong, suratBca, teksPdf]);

    expect(results.map((result) => result.status)).toEqual(['invalid', 'unknown', 'ok']);
    expect(results[2]?.fileName).toBe('laporan.txt');
  });

  it('menolak varian laporan yang ambigu dari isi tanpa menebak, lalu melanjutkan berkas lain', async () => {
    const ambiguous = pdfFile(
      buildTahapanStatementPdf({ ambiguousVariant: true }),
      'isi-campur-sintetis.pdf',
    );
    const valid = pdfFile(buildBcaStatementPdf(), 'valid-setelah-ambigu.pdf');

    const results = await readBatch([ambiguous, valid]);

    expect(results.map((result) => result.status)).toEqual(['warning', 'ok']);
    const rejected = results[0];
    expect(rejected?.statements).toEqual([]);
    expect(rejected?.pageCount).toBe(2);
    expect(rejected?.warnings).toHaveLength(1);
    expect(rejected?.warnings[0]?.code).toBe('ambiguous-variant');
    expect(rejected?.warnings[0]?.message).toMatch(/variant/i);
    expect(rejected?.warnings[0]?.message).toMatch(/could not be confirmed/i);
    expect(rejected?.warnings[0]?.message).not.toMatch(/\d{2,}/);
    expect(results[1]?.statements[0]?.rows).toHaveLength(5);
  });

  it('tetap membaca laporan sebagai varian benar saat keterangan lanjutan menyebut nama varian lain', async () => {
    const file = pdfFile(
      buildTahapanStatementPdf({ continuationText: 'BIAYA CETAK REKENING KORAN' }),
      'keterangan-lanjutan-sintetis.pdf',
    );

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('ok');
    expect(result?.warnings).toEqual([]);
    expect(result?.statements).toHaveLength(1);
    const statement = result?.statements[0];
    expect(statement?.provider).toBe('BCA');
    expect(statement?.variant).toBe('rekening-tahapan');
    expect(statement?.rows).toHaveLength(6);
    expect(statement?.rows[0]?.description).toContain('BIAYA CETAK REKENING KORAN');
  });

  it('tetap membaca berkas lain saat validasi satu berkas melebihi batas bilangan aman', async () => {
    const overflow = pdfFile(buildOverflowStatementPdf(), 'nominal-raksasa-sintetis.pdf');
    const valid = pdfFile(buildBcaStatementPdf(), 'valid-setelah-overflow.pdf');

    const results = await readBatch([overflow, valid]);

    expect(results.map((result) => result.status)).toEqual(['warning', 'ok']);
    const first = results[0];
    expect(first?.statements[0]?.rows).toHaveLength(2);
    expect(first?.statements[0]?.rows[0]?.amount.minor).toBe(Number.MAX_SAFE_INTEGER);
    const codes = first?.warnings.map((warning) => warning.code) ?? [];
    expect(codes).toContain('balance-mismatch');
    expect(codes).toContain('amount-overflow');
    const mismatch = first?.warnings.find((warning) => warning.code === 'balance-mismatch');
    expect(mismatch?.message).toContain('Rp180.143.985.094.819,82');
    expect(mismatch?.message).toContain('Rp0,00');
    expect(mismatch?.expected).toBeUndefined();
    expect(mismatch?.difference).toBeUndefined();
    expect(results[1]?.statements[0]?.rows).toHaveLength(5);
  });

  it('menandai konflik periode halaman kedua sebagai peringatan dan tetap membaca berkas lain di batch', async () => {
    const conflict = pdfFile(
      buildTahapanStatementPdf({ periodPage2: 'NOVEMBER 2027' }),
      'konflik-periode-sintetis.pdf',
    );
    const valid = pdfFile(buildBcaStatementPdf(), 'valid-setelah-konflik.pdf');

    const results = await readBatch([conflict, valid]);

    expect(results.map((result) => result.status)).toEqual(['warning', 'ok']);
    const first = results[0];
    const statement = first?.statements[0];
    expect(statement?.period).toEqual({ months: ['2026-11'], raw: 'NOVEMBER 2026' });
    expect(statement?.rows).toHaveLength(4);
    expect(statement?.rows.every((row) => !row.date.startsWith('2027-'))).toBe(true);
    const conflictWarning = first?.warnings.find((warning) => warning.code === 'period-mismatch');
    expect(conflictWarning).toBeDefined();
    expect(conflictWarning?.page).toBe(2);
    expect(conflictWarning?.message).toContain('NOVEMBER 2027');
    expect(conflictWarning?.message).toContain('NOVEMBER 2026');
    expect(results[1]?.statements[0]?.rows).toHaveLength(5);
  });

  it('mengisolasi overflow dan konflik periode dalam satu batch tanpa menahan berkas valid berikutnya', async () => {
    const overflow = pdfFile(buildOverflowStatementPdf(), 'overflow-sintetis.pdf');
    const conflict = pdfFile(
      buildTahapanStatementPdf({ periodPage2: 'NOVEMBER 2027' }),
      'periode-konflik-sintetis.pdf',
    );
    const valid = pdfFile(buildBcaStatementPdf(), 'valid-terakhir.pdf');

    const results = await readBatch([overflow, conflict, valid]);

    expect(results.map((result) => result.status)).toEqual(['warning', 'warning', 'ok']);
    expect(results[0]?.statements[0]?.rows).toHaveLength(2);
    expect(results[0]?.warnings.map((warning) => warning.code)).toContain('amount-overflow');
    expect(results[1]?.statements[0]?.rows).toHaveLength(4);
    expect(results[1]?.warnings.map((warning) => warning.code)).toContain('period-mismatch');
    expect(results[2]?.statements[0]?.rows).toHaveLength(5);
    expect(results[2]?.fileName).toBe('valid-terakhir.pdf');
  });

  it('menentukan penyedia, varian, dan periode dari isi walau nama berkas ditukar', async () => {
    const classic = pdfFile(buildBcaStatementPdf(), 'tahapan-november-2026.pdf');
    const tahapan = pdfFile(buildTahapanStatementPdf(), 'laporan-bca-januari.pdf');

    const results = await readBatch([classic, tahapan]);

    expect(results.map((result) => result.status)).toEqual(['ok', 'ok']);
    const first = results[0]?.statements[0];
    const second = results[1]?.statements[0];
    expect(first?.provider).toBe('BCA');
    expect(first?.account).toBe('Rekening Tahapan •••• 0000');
    expect(first?.period).toEqual({
      months: ['2026-01'],
      raw: '01/01/2026 - 31/01/2026',
    });
    expect(first?.rows[0]?.date).toBe('2026-01-02');
    expect(second?.provider).toBe('BCA');
    expect(second?.account).toBeUndefined();
    expect(second?.variant).toBe('rekening-tahapan');
    expect(second?.period).toEqual({ months: ['2026-11'], raw: 'NOVEMBER 2026' });
    expect(second?.rows[0]?.date).toBe('2026-11-02');
    expect(JSON.stringify(results)).not.toContain('0000000000');
  });

  it('menandai selisih saldo sebagai peringatan tanpa membuang transaksi yang terbaca', async () => {
    const file = pdfFile(buildBcaStatementPdf({ closingBalance: '9,999,999.00' }), 'selisih.pdf');

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toHaveLength(5);
    const mismatch = result?.warnings.find((warning) => warning.code === 'balance-mismatch');
    expect(mismatch).toBeDefined();
    expect(mismatch?.message).toContain('Rp1.324.500,00');
    expect(mismatch?.message).toContain('Rp9.999.999,00');
  });

  it('menandai saldo belum terverifikasi bila laporan tidak memuat saldo, tanpa mengarang nilai', async () => {
    const file = pdfFile(buildBcaStatementPdf({ omitBalances: true }), 'tanpa-saldo.pdf');

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('warning');
    expect(result?.statements[0]?.rows).toHaveLength(3);
    expect(result?.statements[0]?.openingBalance).toBeUndefined();
    expect(result?.statements[0]?.closingBalance).toBeUndefined();
    expect(result?.statements[0]?.rows.every((row) => row.balance === undefined)).toBe(true);
    expect(result?.warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
    expect(result?.warnings[0]?.message.toLowerCase()).toContain('could not be completed');
  });

  it('mencatat sidik isi berkas SHA-256 dan sidik teks per halaman tanpa menyimpan byte PDF', async () => {
    const bytes = buildBcaStatementPdf();
    const expectedFileHash = createHash('sha256').update(bytes).digest('hex');
    const [first] = await readBatch([pdfFile(bytes, 'nama-satu.pdf')]);
    const [renamed] = await readBatch([pdfFile(bytes, 'nama-lain.pdf')]);
    const [different] = await readBatch([
      pdfFile(buildBcaStatementPdf({ closingBalance: '9,999,999.00' }), 'nama-satu.pdf'),
    ]);

    expect(first?.fingerprint).toBe(expectedFileHash);
    expect(first?.pageFingerprints).toHaveLength(2);
    expect(first?.pageFingerprints?.every((value) => /^[0-9a-f]{64}$/.test(value))).toBe(true);
    expect(renamed?.fingerprint).toBe(first?.fingerprint);
    expect(renamed?.pageFingerprints).toEqual(first?.pageFingerprints);
    expect(different?.fingerprint).not.toBe(first?.fingerprint);
    expect(different?.pageFingerprints?.[0]).toBe(first?.pageFingerprints?.[0]);
    expect(different?.pageFingerprints?.[1]).not.toBe(first?.pageFingerprints?.[1]);
    expect(JSON.stringify(first)).not.toContain('%PDF');

    const directBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    expect(await computeFileFingerprint(directBuffer)).toBe(expectedFileHash);

    const spy = vi
      .spyOn(globalThis.crypto.subtle, 'digest')
      .mockRejectedValueOnce(new Error('Web Crypto tidak tersedia (simulasi).'));
    try {
      expect(await computeFileFingerprint(directBuffer)).toBe(expectedFileHash);
    } finally {
      spy.mockRestore();
    }
  });

  it('tidak mengembalikan byte PDF atau dokumen apa pun dari hasil impor', async () => {
    const [result] = await readBatch([pdfFile(buildBcaStatementPdf(), 'valid.pdf')]);

    expect(containsBinary(result)).toBe(false);
    expect(JSON.stringify(result)).not.toContain('%PDF');
    expect(Object.keys(result ?? {})).toEqual([
      'fileName',
      'status',
      'statements',
      'warnings',
      'pageCount',
      'fingerprint',
      'pageFingerprints',
    ]);
  });

  it('membaca laporan SeaBank mandiri dari isi dengan arah kolom, bunga, pajak, dan ringkasan', async () => {
    const file = pdfFile(buildSeaBankStatementPdf(), 'dokumen-tanpa-nama-bank.pdf');

    const [result] = await readBatch([file]);

    expect(result?.status).toBe('ok');
    expect(result?.pageCount).toBe(2);
    expect(result?.warnings).toEqual([]);
    const statement = result?.statements[0];
    expect(statement).toMatchObject({
      provider: 'SeaBank',
      variant: 'rekening-tabungan',
      currency: 'IDR',
    });
    expect(statement?.period).toEqual({
      months: ['2026-01'],
      raw: '01/01/2026 - 31/01/2026',
    });
    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(106190000);
    expect(statement?.totals).toEqual({
      credit: { minor: 51550000, currency: 'IDR' },
      debit: { minor: 45360000, currency: 'IDR' },
      transactionCount: 8,
    });
    expect(
      statement?.rows.map((row) => [
        row.date,
        row.kind,
        row.entryType,
        row.amount.minor,
        row.pages,
      ]),
    ).toEqual([
      ['2026-01-02', 'debit', 'transfer', -25000000, [1]],
      ['2026-01-03', 'debit', 'payment', -12500000, [1]],
      ['2026-01-04', 'credit', 'interest', 1250000, [1]],
      ['2026-01-05', 'debit', 'tax', -250000, [1]],
      ['2026-01-06', 'credit', 'transfer', 50000000, [1]],
      ['2026-01-07', 'debit', 'payment', -7550000, [1, 2]],
      ['2026-01-08', 'credit', 'interest', 300000, [2]],
      ['2026-01-09', 'debit', 'tax', -60000, [2]],
    ]);
    expect(statement?.rows[0]?.description).toBe(
      'TRANSFER KE REKENING TABUNGAN LAIN A/N NASABAH CONTOH',
    );
    expect(statement?.rows[5]?.description).toBe('PEMBAYARAN BELANJA ONLINE TOKO SINTETIS CONTOH');
  });

  it('membaca arah mutasi SeaBank dari posisi kolom Keluar/Masuk walau urutan kolom ditukar', async () => {
    const [normal] = await readBatch([pdfFile(buildSeaBankStatementPdf(), 'normal.pdf')]);
    const [swapped] = await readBatch([
      pdfFile(buildSeaBankStatementPdf({ swappedColumns: true }), 'kolom-tertukar.pdf'),
    ]);

    expect(swapped?.status).toBe('ok');
    expect(swapped?.warnings).toEqual([]);
    expect(
      swapped?.statements[0]?.rows.map((row) => [row.date, row.kind, row.amount.minor]),
    ).toEqual(normal?.statements[0]?.rows.map((row) => [row.date, row.kind, row.amount.minor]));
    expect(swapped?.statements[0]?.totals).toEqual(normal?.statements[0]?.totals);
    expect(swapped?.statements[0]?.closingBalance?.minor).toBe(106190000);
  });

  it('mengimpor gabungan BCA dan SeaBank dengan nama berkas tertukar berdasarkan isi', async () => {
    const files = [
      pdfFile(buildSeaBankStatementPdf(), 'laporan-bca-januari-2026.pdf'),
      pdfFile(buildBcaStatementPdf(), 'seabank-januari-2026.pdf'),
      pdfFile(buildSeaBankStatementPdf({ currency: 'USD' }), 'tahapan-november-2026.pdf'),
    ];

    const results = await readBatch(files);

    expect(results.map((result) => result.status)).toEqual(['ok', 'ok', 'ok']);
    expect(results.map((result) => result.statements[0]?.provider)).toEqual([
      'SeaBank',
      'BCA',
      'SeaBank',
    ]);
    expect(results.map((result) => result.statements[0]?.variant)).toEqual([
      'rekening-tabungan',
      'rekening-tahapan',
      'rekening-tabungan',
    ]);
    expect(results[0]?.statements[0]?.rows).toHaveLength(8);
    expect(results[1]?.statements[0]?.rows).toHaveLength(5);
    expect(results[2]?.statements[0]?.currency).toBe('USD');
    expect(results[2]?.statements[0]?.rows[0]?.amount).toEqual({
      minor: -25000000,
      currency: 'USD',
    });
  });

  it('menolak berkas yang cocok dengan lebih dari satu adapter sebagai varian ambigu tanpa menebak', async () => {
    const ambiguous = pdfFile(buildAmbiguousBankPdf(), 'campur-sintetis.pdf');
    const valid = pdfFile(buildSeaBankStatementPdf(), 'seabank-valid.pdf');

    const results = await readBatch([ambiguous, valid]);

    expect(results.map((result) => result.status)).toEqual(['warning', 'ok']);
    const rejected = results[0];
    expect(rejected?.statements).toEqual([]);
    expect(rejected?.pageCount).toBe(1);
    expect(rejected?.warnings).toHaveLength(1);
    expect(rejected?.warnings[0]?.code).toBe('ambiguous-variant');
    expect(rejected?.warnings[0]?.message).toMatch(/BCA and SeaBank/);
    expect(rejected?.warnings[0]?.message).toMatch(/could not be confirmed/i);
    expect(rejected?.warnings[0]?.message).not.toMatch(/\d{2,}/);
    expect(results[1]?.statements[0]?.rows).toHaveLength(8);
  });

  it('mengimpor gabungan BCA, SeaBank, dan dua varian Jenius dengan nama berkas tertukar', async () => {
    const files = [
      pdfFile(buildJeniusStatementPdf({ format: 'lama' }), 'seabank-januari-2026.pdf'),
      pdfFile(buildJeniusStatementPdf({ format: 'baru' }), 'laporan-bca-januari-2026.pdf'),
      pdfFile(buildBcaStatementPdf(), 'jenius-format-lama-2026.pdf'),
      pdfFile(buildSeaBankStatementPdf(), 'jenius-format-baru-2026.pdf'),
    ];

    const results = await readBatch(files);

    expect(results.map((result) => result.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(results.map((result) => result.statements[0]?.provider)).toEqual([
      'Jenius',
      'Jenius',
      'BCA',
      'SeaBank',
    ]);
    expect(results.map((result) => result.statements[0]?.variant)).toEqual([
      'format-lama',
      'format-baru',
      'rekening-tahapan',
      'rekening-tabungan',
    ]);
    expect(
      results[0]?.statements.map((statement) => [
        statement.account,
        statement.currency,
        statement.rows.length,
      ]),
    ).toEqual([
      ['Rekening Utama', 'IDR', 5],
      ['Saver', 'IDR', 2],
      ['e-Card', 'IDR', 3],
      ['Rekening Utama', 'USD', 3],
    ]);
    expect(results[1]?.statements.map((statement) => statement.account)).toEqual([
      'Rekening Utama',
      'Saver',
      'e-Card',
      'Rekening Utama',
    ]);
    expect(results[1]?.statements.flatMap((statement) => statement.rows)).toHaveLength(13);
    expect(results[0]?.warnings).toEqual([]);
    expect(results[1]?.warnings).toEqual([]);
  });

  it('mengimpor Jenius Kartu Kredit dari isi tanpa bentrok dengan Jenius Rekening dan memisahkan tanggal belanja/pembukuan', async () => {
    const files = [
      pdfFile(buildJeniusCreditCardPdf(), 'jenius-format-baru-2026.pdf'),
      pdfFile(buildJeniusStatementPdf({ format: 'baru' }), 'jenius-cc-nov-2026.pdf'),
      pdfFile(buildJeniusCreditCardPdf({ rollover: true }), 'laporan-bca-januari-2026.pdf'),
    ];

    const results = await readBatch(files);

    expect(results.map((result) => result.status)).toEqual(['ok', 'ok', 'ok']);
    const card = results[0]?.statements[0];
    expect(card).toMatchObject({
      provider: 'Jenius',
      variant: 'format-baru',
      account: 'Kartu Kredit',
      cardLast4: '8842',
    });
    expect(card?.rows).toHaveLength(5);
    expect(card?.rows[0]?.postedDate).toBe('2026-11-25');
    expect(card?.billing).toEqual({
      statementDate: '2026-11-26',
      dueDate: '2026-12-11',
      billingCycleDay: 26,
    });
    expect(results[1]?.statements).toHaveLength(4);
    expect(results[1]?.statements[0]?.account).toBe('Rekening Utama');
    expect(results[2]?.statements[0]?.account).toBe('Kartu Kredit');
    expect(results[2]?.statements[0]?.rows[0]?.date).toBe('2025-12-28');
    expect(JSON.stringify(results)).not.toContain('0000 0000 0000 8842');
  });

  it('mengimpor GoPay dari isi walau nama berkas tertukar dan memisahkan dompet serta tabungan', async () => {
    const results = await readBatch([
      pdfFile(buildGoPayStatementPdf(), 'laporan-bca-desember-2026.pdf'),
      pdfFile(buildBcaStatementPdf(), 'gopay-desember-2026.pdf'),
    ]);

    expect(results.map((result) => result.status)).toEqual(['ok', 'ok']);
    const gopay = results[0];
    expect(
      gopay?.statements.map((statement) => [
        statement.provider,
        statement.account,
        statement.variant,
      ]),
    ).toEqual([
      ['GoPay', 'GoPay Saldo', 'dompet-digital'],
      ['GoPay', 'GoPay Tabungan', 'dompet-digital'],
    ]);
    expect(gopay?.statements.flatMap((statement) => statement.rows)).toHaveLength(10);
    expect(gopay?.statements[0]?.rows[1]?.externalId).toBe('GP-20261205-0002');
    expect(gopay?.statements[0]?.rows[2]?.pages).toEqual([1, 2]);
    expect(gopay?.warnings).toEqual([]);
    expect(results[1]?.statements[0]?.provider).toBe('BCA');
  });

  it('mengimpor riwayat pesanan Gojek dari isi walau nama berkas tertukar dan tanpa alamat tersimpan', async () => {
    const results = await readBatch([
      pdfFile(buildGojekOrderHistoryPdf(), 'laporan-bca-desember-2026.pdf'),
      pdfFile(buildGoPayStatementPdf(), 'riwayat-pesanan-gojek.pdf'),
    ]);

    expect(results.map((result) => result.status)).toEqual(['ok', 'ok']);
    expect(results[0]?.statements[0]).toMatchObject({
      provider: 'Gojek',
      variant: 'riwayat-pesanan',
      kind: 'estimate',
    });
    expect(results[0]?.statements[0]?.rows).toHaveLength(5);
    expect(results[0]?.statements[0]?.rows[2]).toMatchObject({
      date: '2026-12-20',
      time: '20:05',
      service: 'GoSend',
      paymentMethod: 'Tunai',
      externalId: 'ORD-20261220-0031',
      pages: [1, 2],
    });
    expect(JSON.stringify(results[0])).not.toContain('Jl. Contoh Sintetis');
    expect(JSON.stringify(results[0])).not.toContain('Jl. Tujuan Sintetis');
    expect(JSON.stringify(results[0])).not.toContain('Jl. Pengantaran Sintetis');
    expect(results[1]?.statements[0]?.provider).toBe('GoPay');
  });

  it('mengembalikan daftar kosong untuk batch kosong', async () => {
    await expect(readBatch([])).resolves.toEqual([]);
  });
});
