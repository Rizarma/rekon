import { describe, expect, it } from 'vitest';

import { parseBca } from '../src/adapters/bca';
import type { Page } from '../src/model';
import { validate } from '../src/validate';
import {
  bcaHeader,
  bcaRow,
  continuationRow,
  makePage,
  run,
  type LineSpec,
  type RunSpec,
} from './support/pages';

function bcaPageTotal(lines: LineSpec[]) {
  return makePage(1, [...bcaHeader(1, 1), ...lines]);
}

describe('parseBca', () => {
  it('mengenali laporan BCA dari isi, bukan nama berkas, dan menolak laporan bank lain', () => {
    const bca = bcaPageTotal([
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      bcaRow(672, '02/01/2026', 'TRSF E-BANKING DB 0201/WS0001', {
        debit: '250,000.00',
        balance: '750,000.00',
      }),
      bcaRow(658, '31/01/2026', 'SALDO AKHIR', { balance: '750,000.00' }),
    ]);
    const otherBank = makePage(1, [
      { y: 800, runs: [run('PT BANK LAIN Tbk', 40)] },
      { y: 788, runs: [run('LAPORAN REKENING KORAN', 40)] },
      { y: 776, runs: [run('Mata Uang : IDR', 40)] },
      { y: 750, runs: [run('Tanggal', 40), run('Keterangan', 95), run('Saldo', 500)] },
      { y: 738, runs: [run('Debit', 300), run('Kredit', 400)] },
      {
        y: 720,
        runs: [
          run('01/01/2026', 40),
          run('SETORAN', 95),
          run('250,000.00', 330),
          run('1,250,000.00', 530),
        ],
      },
    ]);

    const statements = parseBca([bca]);
    expect(statements).toHaveLength(1);
    expect(statements[0]?.provider).toBe('BCA');
    expect(statements[0]?.variant).toBe('rekening-tahapan');
    expect(statements[0]?.currency).toBe('IDR');
    expect(parseBca([otherBank])).toEqual([]);
    expect(parseBca([])).toEqual([]);
  });

  it('menyimpan periode laporan yang terbaca dari isi untuk ditampilkan per berkas', () => {
    const januari = bcaPageTotal([
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      bcaRow(672, '02/01/2026', 'SETORAN TUNAI', { credit: '50,000.00', balance: '1,050,000.00' }),
      bcaRow(658, '31/01/2026', 'SALDO AKHIR', { balance: '1,050,000.00' }),
    ]);
    const [classic] = parseBca([januari]);
    expect(classic?.period).toEqual({ months: ['2026-01'], raw: '01/01/2026 - 31/01/2026' });

    const [tahapan] = parseBca(novemberTahapanPages());
    expect(tahapan?.period).toEqual({ months: ['2026-11'], raw: 'NOVEMBER 2026' });

    const [tanpaPeriode] = parseBca(novemberTahapanPages({ period: null }));
    expect(tanpaPeriode?.period).toBeUndefined();
  });

  it('menandai konflik PERIODE antarhalaman dan tidak menebak tahun transaksi halaman yang bertentangan', () => {
    const [statement] = parseBca(novemberTahapanPages({ periodPage2: 'NOVEMBER 2027' }));

    expect(statement).toBeDefined();
    expect(statement?.period).toEqual({ months: ['2026-11'], raw: 'NOVEMBER 2026' });
    expect(statement?.rows.map((row) => row.date)).toEqual([
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
    ]);
    expect(statement?.rows.some((row) => row.date.startsWith('2027-'))).toBe(false);
    const conflictWarnings =
      statement?.warnings.filter((warning) => warning.code === 'period-mismatch') ?? [];
    expect(conflictWarnings.length).toBeGreaterThanOrEqual(1);
    expect(conflictWarnings[0]?.page).toBe(2);
    expect(conflictWarnings[0]?.message).toContain('NOVEMBER 2027');
    expect(conflictWarnings[0]?.message).toContain('NOVEMBER 2026');
    expect(conflictWarnings[0]?.message).toMatch(/without guessing|not guessed/i);
    expect(validate(statement!).some((warning) => warning.code === 'balance-mismatch')).toBe(true);
  });

  it('menerima periode halaman berurutan lintas tahun dan memakai periode tiap halaman', () => {
    const [decemberPage, januaryPage] = novemberTahapanPages({
      period: 'DESEMBER 2026',
      periodPage2: 'JANUARI 2027',
    });
    const pages = [
      pageWithTextReplacements(decemberPage!, '/11', '/12'),
      pageWithTextReplacements(januaryPage!, '/11', '/01'),
    ];

    const [statement] = parseBca(pages);

    expect(statement).toBeDefined();
    expect(statement?.period).toEqual({ months: ['2026-12'], raw: 'DESEMBER 2026' });
    expect(statement?.warnings).toEqual([]);
    expect(statement?.rows.map((row) => row.date)).toEqual([
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2027-01-06',
      '2027-01-07',
    ]);
    expect(statement?.rows).toHaveLength(6);
    expect(validate(statement!)).toEqual([]);
  });

  it('menolak varian yang isinya memuat penanda dua varian sekaligus tanpa menebak', () => {
    const [page1, page2] = novemberTahapanPages();
    const marker = {
      y: 780,
      text: 'LAPORAN REKENING KORAN',
      runs: [{ text: 'LAPORAN REKENING KORAN', x: 40, width: 90 }],
    };
    const conflicting = { ...page1!, lines: [...page1!.lines, marker] };

    expect(parseBca([conflicting, page2!])).toEqual([]);
  });

  it('tidak menganggap baris lanjutan yang menyebut nama varian lain sebagai judul varian', () => {
    const page = bcaPageTotal([
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      bcaRow(672, '02/01/2026', 'TRSF E-BANKING DB 0201/WS0001', {
        debit: '250,000.00',
        balance: '750,000.00',
      }),
      { y: 660, runs: [run('BIAYA CETAK REKENING KORAN', 95)] },
      bcaRow(646, '03/01/2026', 'SETORAN TUNAI', {
        credit: '50,000.00',
        balance: '800,000.00',
      }),
      bcaRow(632, '31/01/2026', 'SALDO AKHIR', { balance: '800,000.00' }),
    ]);

    const [statement] = parseBca([page]);

    expect(statement).toBeDefined();
    expect(statement?.variant).toBe('rekening-tahapan');
    expect(statement?.rows).toHaveLength(2);
    expect(statement?.rows[0]?.description).toBe(
      'TRSF E-BANKING DB 0201/WS0001 BIAYA CETAK REKENING KORAN',
    );
    expect(statement?.warnings).toEqual([]);
    expect(validate(statement!)).toEqual([]);
  });

  it('membaca tanggal, keterangan, jenis, nominal presisi, saldo, dan halaman sumber', () => {
    const page = bcaPageTotal([
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      bcaRow(672, '02/01/2026', 'TRSF E-BANKING DB 0201/WS0001', {
        debit: '250,000.00',
        balance: '750,000.00',
      }),
      bcaRow(658, '03/01/26', 'GAJI BULANAN', { credit: '500.000,00', balance: '1.250.000,00' }),
      bcaRow(644, '31/01/2026', 'SALDO AKHIR', { balance: '1.250.000,00' }),
    ]);

    const [statement] = parseBca([page]);
    expect(statement).toBeDefined();
    expect(statement?.openingBalance).toEqual({ minor: 100000000, currency: 'IDR' });
    expect(statement?.closingBalance).toEqual({ minor: 125000000, currency: 'IDR' });
    expect(statement?.rows).toEqual([
      {
        date: '2026-01-02',
        description: 'TRSF E-BANKING DB 0201/WS0001',
        kind: 'debit',
        amount: { minor: -25000000, currency: 'IDR' },
        balance: { minor: 75000000, currency: 'IDR' },
        pages: [1],
      },
      {
        date: '2026-01-03',
        description: 'GAJI BULANAN',
        kind: 'credit',
        amount: { minor: 50000000, currency: 'IDR' },
        balance: { minor: 125000000, currency: 'IDR' },
        pages: [1],
      },
    ]);
    expect(statement?.warnings).toEqual([]);
  });

  it('membaca 1,234.50 dan 1.234,50 sebagai nilai yang sama serta memisahkan mata uang', () => {
    const idrPage = bcaPageTotal([
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '10,000.00' }),
      bcaRow(672, '02/01/2026', 'BELANJA A', { debit: '1,234.50', balance: '8,765.50' }),
      bcaRow(658, '03/01/2026', 'BELANJA B', { debit: '1.234,50', balance: '7.531,00' }),
      bcaRow(644, '31/01/2026', 'SALDO AKHIR', { balance: '7.531,00' }),
    ]);
    const usdPage = makePage(1, [
      ...bcaHeader(1, 1, 800, 'USD'),
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '100.00' }),
      bcaRow(672, '02/01/2026', 'ONLINE PURCHASE', { debit: '12.34', balance: '87.66' }),
      bcaRow(658, '31/01/2026', 'SALDO AKHIR', { balance: '87.66' }),
    ]);

    const [idr] = parseBca([idrPage]);
    expect(idr?.currency).toBe('IDR');
    expect(idr?.rows.map((row) => row.amount.minor)).toEqual([-123450, -123450]);
    expect(idr?.rows.every((row) => row.amount.currency === 'IDR')).toBe(true);
    expect(validate(idr!)).toEqual([]);

    const [usd] = parseBca([usdPage]);
    expect(usd?.currency).toBe('USD');
    expect(usd?.rows[0]?.amount).toEqual({ minor: -1234, currency: 'USD' });
    expect(usd?.rows[0]?.balance).toEqual({ minor: 8766, currency: 'USD' });
    expect(validate(usd!)).toEqual([]);
  });

  it('mengabaikan header, footer, dan halaman berulang tanpa menjadi transaksi', () => {
    const page1 = makePage(1, [
      ...bcaHeader(1, 2),
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      bcaRow(672, '02/01/2026', 'TRSF E-BANKING DB 0201/WS0001', {
        debit: '250,000.00',
        balance: '750,000.00',
      }),
      { y: 60, runs: [run('Halaman 1 dari 2', 260), run('Dicetak tanggal 31/01/2026', 40)] },
    ]);
    const page2 = makePage(2, [
      ...bcaHeader(2, 2),
      { y: 686, runs: [run('Cabang : KCU CONTOH', 40)] },
      bcaRow(672, '03/01/2026', 'SETORAN TUNAI', { credit: '50,000.00', balance: '800,000.00' }),
      bcaRow(658, '31/01/2026', 'SALDO AKHIR', { balance: '800,000.00' }),
    ]);

    const [statement] = parseBca([page1, page2]);
    expect(statement?.rows.map((row) => row.description)).toEqual([
      'TRSF E-BANKING DB 0201/WS0001',
      'SETORAN TUNAI',
    ]);
    expect(statement?.rows.map((row) => row.pages)).toEqual([[1], [2]]);
    expect(statement?.warnings).toEqual([]);
  });

  it('menyatukan keterangan dan nominal yang berlanjut lintas halaman menjadi satu transaksi', () => {
    const page1 = makePage(1, [
      ...bcaHeader(1, 2),
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      bcaRow(672, '02/01/2026', 'TRSF E-BANKING DB 0201/WS0001', {
        debit: '250,000.00',
        balance: '750,000.00',
      }),
      bcaRow(658, '05/01/2026', 'TRSF E-BANKING DB 0501/WS0003'),
      { y: 60, runs: [run('Halaman 1 dari 2', 260)] },
    ]);
    const page2 = makePage(2, [
      ...bcaHeader(2, 2),
      continuationRow(686, 'KETERANGAN LANJUTAN LINTAS HALAMAN', {
        debit: '75,500.00',
        balance: '674,500.00',
      }),
      bcaRow(672, '06/01/2026', 'SETORAN TUNAI', { credit: '200,000.00', balance: '874,500.00' }),
      bcaRow(658, '31/01/2026', 'SALDO AKHIR', { balance: '874,500.00' }),
    ]);

    const [statement] = parseBca([page1, page2]);
    expect(statement?.rows).toHaveLength(3);
    expect(statement?.rows[0]).toMatchObject({
      date: '2026-01-02',
      pages: [1],
      amount: { minor: -25000000 },
    });
    expect(statement?.rows[1]).toEqual({
      date: '2026-01-05',
      description: 'TRSF E-BANKING DB 0501/WS0003 KETERANGAN LANJUTAN LINTAS HALAMAN',
      kind: 'debit',
      amount: { minor: -7550000, currency: 'IDR' },
      balance: { minor: 67450000, currency: 'IDR' },
      pages: [1, 2],
    });
    expect(statement?.rows[2]).toMatchObject({ date: '2026-01-06', pages: [2] });
    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(87450000);
    expect(statement?.warnings).toEqual([]);
  });

  it('tetap menggabungkan keterangan lanjutan saat nominal sudah ada di halaman sebelumnya', () => {
    const page1 = makePage(1, [
      ...bcaHeader(1, 2),
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      bcaRow(672, '02/01/2026', 'TRSF E-BANKING DB 0201/WS0001', {
        debit: '250,000.00',
        balance: '750,000.00',
      }),
      bcaRow(658, '05/01/2026', 'PEMBELIAN ONLINE', {
        debit: '10,000.00',
        balance: '740,000.00',
      }),
    ]);
    const page2 = makePage(2, [
      ...bcaHeader(2, 2),
      continuationRow(686, 'LANJUTAN KETERANGAN DI HALAMAN DUA'),
      bcaRow(672, '06/01/2026', 'SETORAN TUNAI', { credit: '10,000.00', balance: '750,000.00' }),
      bcaRow(658, '31/01/2026', 'SALDO AKHIR', { balance: '750,000.00' }),
    ]);

    const [statement] = parseBca([page1, page2]);
    expect(statement?.rows).toHaveLength(3);
    expect(statement?.rows[1]).toMatchObject({
      description: 'PEMBELIAN ONLINE LANJUTAN KETERANGAN DI HALAMAN DUA',
      pages: [1, 2],
      amount: { minor: -1000000 },
      balance: { minor: 74000000 },
    });
  });

  it('tidak mengarang angka: baris bermasalah dilewati dengan peringatan yang jelas', () => {
    const page = bcaPageTotal([
      bcaRow(686, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      bcaRow(672, '15/01/2026', 'TRANSAKSI TANPA NOMINAL', { balance: '700,000.00' }),
      bcaRow(658, '16/01/2026', 'BIAYA ADMIN', { debit: '12,34,56', balance: '690,000.00' }),
      bcaRow(644, '32/01/2026', 'TANGGAL TIDAK VALID', {
        debit: '10,000.00',
        balance: '680,000.00',
      }),
      bcaRow(630, '18/01/2026', 'TRANSFER VALID', { debit: '10,000.00', balance: '690,000.00' }),
      bcaRow(616, '31/01/2026', 'SALDO AKHIR', { balance: '690,000.00' }),
    ]);

    const [statement] = parseBca([page]);
    expect(statement?.rows).toHaveLength(1);
    expect(statement?.rows[0]).toMatchObject({
      date: '2026-01-18',
      description: 'TRANSFER VALID',
      amount: { minor: -1000000 },
      pages: [1],
    });
    const codes = statement?.warnings.map((warning) => warning.code) ?? [];
    expect(codes).toEqual(
      expect.arrayContaining(['missing-amount', 'invalid-amount', 'invalid-date']),
    );
    expect(statement?.warnings.every((warning) => warning.page === 1)).toBe(true);
    expect(statement?.warnings.every((warning) => warning.message.length > 0)).toBe(true);
  });

  it('membaca ringkasan saldo awal dan saldo akhir tanpa label tanggal', () => {
    const page = bcaPageTotal([
      bcaRow(686, '02/01/2026', 'SETORAN TUNAI', { credit: '200,000.00' }),
      { y: 660, runs: [run('Saldo Awal', 400), { text: '1,000,000.00', x: 531, width: 54 }] },
      { y: 646, runs: [run('Saldo Akhir', 400), { text: '1,200,000.00', x: 531, width: 54 }] },
    ]);

    const [statement] = parseBca([page]);
    expect(statement?.rows).toHaveLength(1);
    expect(statement?.rows[0]).toMatchObject({
      description: 'SETORAN TUNAI',
      amount: { minor: 20000000 },
    });
    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(120000000);
    expect(statement?.warnings).toEqual([]);
  });
});

const T = {
  date: 40,
  description: 95,
  cbg: 315,
  cbgRight: 350,
  mutasi: 380,
  mutasiRight: 480,
  mutasiSeparateRight: 465,
  saldo: 495,
  saldoRight: 585,
} as const;

const TAHAPAN_NOTE =
  'Catatan: Laporan ini adalah bukti mutasi rekening tagihan BCA. Hubungi 1500888 untuk informasi.';

function rightRun(text: string, rightEdge: number): RunSpec {
  const width = text.length * 4.5;
  return { text, x: rightEdge - width, width };
}

interface TahapanHeaderOptions {
  period?: string | null;
  currency?: string;
  note?: string | null;
  title?: string | null;
}

function tahapanHeader(
  pageNumber: number,
  totalPages: number,
  options: TahapanHeaderOptions = {},
): LineSpec[] {
  const period = options.period === undefined ? 'NOVEMBER 2026' : options.period;
  const note = options.note === undefined ? TAHAPAN_NOTE : options.note;
  const title = options.title === undefined ? 'REKENING TAHAPAN' : options.title;
  const lines: LineSpec[] = [];
  if (note !== null) lines.push({ y: 800, runs: [run(note, 40)] });
  lines.push({ y: 786, runs: [run(`Halaman ${pageNumber} dari ${totalPages}`, 480)] });
  if (title !== null) lines.push({ y: 772, runs: [run(title, 40)] });
  if (period !== null) lines.push({ y: 758, runs: [run(`PERIODE : ${period}`, 40)] });
  lines.push({ y: 744, runs: [run(`MATA UANG : ${options.currency ?? 'IDR'}`, 40)] });
  lines.push({
    y: 714,
    runs: [
      run('TANGGAL', T.date),
      run('KETERANGAN', T.description),
      run('CBG', T.cbg),
      run('MUTASI', T.mutasi),
      run('SALDO', T.saldo),
    ],
  });
  return lines;
}

interface TahapanRowOptions {
  cbg?: string;
  mutation?: string;
  marker?: 'DB' | 'CR';
  balance?: string;
  extra?: RunSpec[];
}

function tahapanRow(
  y: number,
  date: string,
  description: string,
  options: TahapanRowOptions = {},
): LineSpec {
  const runs: RunSpec[] = [run(date, T.date), run(description, T.description)];
  if (options.cbg !== undefined) runs.push(rightRun(options.cbg, T.cbgRight));
  if (options.mutation !== undefined) {
    if (options.marker) {
      runs.push(rightRun(options.mutation, T.mutasiSeparateRight));
      runs.push(run(options.marker, 470));
    } else {
      runs.push(rightRun(options.mutation, T.mutasiRight));
    }
  }
  if (options.balance !== undefined) runs.push(rightRun(options.balance, T.saldoRight));
  if (options.extra) runs.push(...options.extra);
  return { y, runs };
}

function tahapanText(y: number, text: string, x = 95): LineSpec {
  return { y, runs: [run(text, x)] };
}

function tahapanSummary(yStart: number, entries: { label: string; value: string }[]): LineSpec[] {
  return entries.map((entry, index) => ({
    y: yStart - index * 14,
    runs: [run(entry.label, 330), rightRun(entry.value, 585)],
  }));
}

interface NovemberOptions {
  footer?: Partial<Record<'opening' | 'credit' | 'debit' | 'closing' | 'count', string>>;
  period?: string | null;
  periodPage2?: string | null;
  note?: string | null;
  title?: string | null;
}

function pageWithTextReplacements(page: Page, from: string, to: string): Page {
  return {
    ...page,
    lines: page.lines.map((line) => ({
      ...line,
      text: line.text.replaceAll(from, to),
      runs: line.runs.map((entry) => ({ ...entry, text: entry.text.replaceAll(from, to) })),
    })),
  };
}

function novemberTahapanPages(options: NovemberOptions = {}) {
  const opening = options.footer?.opening ?? '1,000,000.00';
  const footer = {
    opening,
    credit: '600,000.00',
    debit: '350,500.00',
    closing: '1,249,500.00',
    count: '6',
    ...options.footer,
  };
  const page1 = makePage(1, [
    ...tahapanHeader(1, 2, options),
    tahapanRow(686, '01/11', 'SALDO AWAL', { balance: opening }),
    tahapanRow(670, '02/11', 'TRSF E-BANKING DB 0201/WS0001 REF 123456', {
      cbg: '1234',
      mutation: '250,000.00 DB',
      balance: '750,000.00',
    }),
    tahapanRow(654, '03/11', 'BIAYA ADMINISTRASI', {
      cbg: '0000',
      mutation: '15,000.00',
      marker: 'DB',
      balance: '735,000.00',
    }),
    tahapanRow(638, '04/11', 'SETORAN TUNAI 998877', {
      cbg: '0456',
      mutation: '500,000.00',
      balance: '1,235,000.00',
    }),
    tahapanRow(622, '05/11', 'TRSF E-BANKING DB 0501/WS0002', {
      cbg: '1234',
      mutation: '75,500.00DB',
      balance: '1,159,500.00',
    }),
    { y: 60, runs: [run('Dicetak tanggal 30/11/2026', 40)] },
  ]);
  const page2 = makePage(2, [
    ...tahapanHeader(2, 2, {
      ...options,
      period: options.periodPage2 === undefined ? options.period : options.periodPage2,
    }),
    tahapanText(686, 'TANGGAL :06/11'),
    tahapanText(670, 'KETERANGAN LANJUTAN LINTAS HALAMAN'),
    tahapanRow(654, '06/11', 'SETORAN TUNAI', {
      cbg: '0000',
      mutation: '100,000.00',
      balance: '1,259,500.00',
    }),
    tahapanRow(638, '07/11', 'BIAYA ADMINISTRASI', {
      cbg: '0000',
      mutation: '10,000.00 DB',
      balance: '1,249,500.00',
    }),
    ...tahapanSummary(590, [
      { label: 'SALDO AWAL', value: footer.opening },
      { label: 'MUTASI CR', value: footer.credit },
      { label: 'MUTASI DB', value: footer.debit },
      { label: 'SALDO AKHIR', value: footer.closing },
      { label: 'JUMLAH TRANSAKSI', value: footer.count },
    ]),
    { y: 60, runs: [run('Dicetak tanggal 30/11/2026', 40)] },
  ]);
  return [page1, page2];
}

describe('Tahapan: parseBca varian REKENING TAHAPAN (DD/MM, kolom MUTASI tunggal, CBG, footer ringkasan)', () => {
  it('membaca transaksi, CBG, mutasi DB/kredit, saldo, lintas halaman, dan total footer yang cocok', () => {
    const [statement] = parseBca(novemberTahapanPages());

    expect(statement).toBeDefined();
    expect(statement?.variant).toBe('rekening-tahapan');
    expect(statement?.currency).toBe('IDR');
    expect(statement?.openingBalance).toEqual({ minor: 100000000, currency: 'IDR' });
    expect(statement?.closingBalance).toEqual({ minor: 124950000, currency: 'IDR' });
    expect(statement?.totals).toEqual({
      credit: { minor: 60000000, currency: 'IDR' },
      debit: { minor: 35050000, currency: 'IDR' },
      transactionCount: 6,
    });
    expect(statement?.warnings).toEqual([]);
    expect(statement?.rows.map((row) => row.date)).toEqual([
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
    ]);
    expect(statement?.rows.map((row) => row.kind)).toEqual([
      'debit',
      'debit',
      'credit',
      'debit',
      'credit',
      'debit',
    ]);
    expect(statement?.rows.map((row) => row.amount.minor)).toEqual([
      -25000000, -1500000, 50000000, -7550000, 10000000, -1000000,
    ]);
    expect(statement?.rows.map((row) => row.balance?.minor)).toEqual([
      75000000, 73500000, 123500000, 115950000, 125950000, 124950000,
    ]);
    expect(statement?.rows.map((row) => row.pages)).toEqual([[1], [1], [1], [1, 2], [2], [2]]);
    expect(statement?.rows[0]?.description).toBe('TRSF E-BANKING DB 0201/WS0001 REF 123456');
    expect(statement?.rows[3]?.description).toBe(
      'TRSF E-BANKING DB 0501/WS0002 TANGGAL :06/11 KETERANGAN LANJUTAN LINTAS HALAMAN',
    );
    expect(statement?.rows[4]?.description).toBe('SETORAN TUNAI');
    expect(validate(statement!)).toEqual([]);
  });

  it('menganggap MUTASI tanpa DB sebagai kredit, mengenali CR eksplisit, dan memakai total footer saat saldo tidak tersedia', () => {
    const page = makePage(1, [
      ...tahapanHeader(1, 1, { period: 'NOVEMBER 2026' }),
      tahapanRow(686, '02/11', 'SETORAN A', { cbg: '0000', mutation: '100,000.00' }),
      tahapanRow(670, '03/11', 'SETORAN B', { cbg: '0000', mutation: '50,000.00 CR' }),
      tahapanRow(654, '04/11', 'BIAYA ADMINISTRASI', {
        cbg: '0000',
        mutation: '10,000.00 DB',
      }),
      ...tahapanSummary(600, [
        { label: 'MUTASI CR', value: '150,000.00' },
        { label: 'MUTASI DB', value: '10,000.00' },
        { label: 'JUMLAH TRANSAKSI', value: '3' },
      ]),
    ]);

    const [statement] = parseBca([page]);

    expect(
      statement?.rows.map((row) => [row.date, row.kind, row.amount.minor, row.balance]),
    ).toEqual([
      ['2026-11-02', 'credit', 10000000, undefined],
      ['2026-11-03', 'credit', 5000000, undefined],
      ['2026-11-04', 'debit', -1000000, undefined],
    ]);
    expect(statement?.warnings).toEqual([]);
    expect(statement?.totals).toEqual({
      credit: { minor: 15000000, currency: 'IDR' },
      debit: { minor: 1000000, currency: 'IDR' },
      transactionCount: 3,
    });
    expect(validate(statement!).map((warning) => warning.code)).toEqual(['balance-unverified']);
  });

  it('menandai total mutasi CR/DB dan jumlah transaksi footer yang tidak cocok tanpa mengubah baris terbaca', () => {
    const [statement] = parseBca(
      novemberTahapanPages({
        footer: { credit: '999,000.00', debit: '1.00', count: '9' },
      }),
    );

    expect(statement?.rows).toHaveLength(6);
    expect(statement?.totals).toEqual({
      credit: { minor: 99900000, currency: 'IDR' },
      debit: { minor: 100, currency: 'IDR' },
      transactionCount: 9,
    });
    expect(statement?.warnings).toEqual([]);

    const warnings = validate(statement!);
    const codes = warnings.map((warning) => warning.code);
    expect(codes.filter((code) => code === 'total-mismatch')).toHaveLength(2);
    expect(codes).toContain('count-mismatch');
    expect(codes).not.toContain('balance-mismatch');

    const creditMessage = warnings.find((warning) => warning.message.includes('credit'))?.message;
    expect(creditMessage).toContain('Rp999.000,00');
    expect(creditMessage).toContain('Rp600.000,00');
    const debitMessage = warnings.find((warning) => warning.message.includes('debit'))?.message;
    expect(debitMessage).toContain('Rp1,00');
    expect(debitMessage).toContain('Rp350.500,00');
    const countMessage = warnings.find((warning) => warning.code === 'count-mismatch')?.message;
    expect(countMessage).toContain('9');
    expect(countMessage).toContain('6');
  });

  it('menandai saldo akhir footer yang tidak cocok dengan saldo awal dan mutasi', () => {
    const [statement] = parseBca(novemberTahapanPages({ footer: { closing: '2,000,000.00' } }));

    expect(statement?.closingBalance).toEqual({ minor: 200000000, currency: 'IDR' });
    const warnings = validate(statement!);
    expect(warnings.map((warning) => warning.code)).toEqual(['balance-mismatch']);
    expect(warnings[0]?.message).toContain('Rp1.249.500,00');
    expect(warnings[0]?.message).toContain('Rp2.000.000,00');
  });

  it('tidak menebak tahun saat PERIODE tidak ada atau tidak dapat dibaca', () => {
    const [missingPeriod] = parseBca(novemberTahapanPages({ period: null }));
    expect(missingPeriod).toBeDefined();
    expect(missingPeriod?.rows).toEqual([]);
    expect(missingPeriod?.warnings.length).toBeGreaterThanOrEqual(7);
    expect(missingPeriod?.warnings.every((warning) => warning.code === 'period-missing')).toBe(
      true,
    );
    expect(missingPeriod?.warnings[0]?.message).toMatch(/year|period/i);
    expect(missingPeriod?.openingBalance?.minor).toBe(100000000);
    expect(missingPeriod?.closingBalance?.minor).toBe(124950000);

    const [unreadable] = parseBca(novemberTahapanPages({ period: 'TAHUN INI' }));
    expect(unreadable?.rows).toEqual([]);
    expect(unreadable?.warnings.every((warning) => warning.code === 'period-missing')).toBe(true);
  });

  it('memakai tahun periode secara aman termasuk pergantian tahun Desember/Januari', () => {
    const shortStatement = (period: string, dates: string[]) => {
      const page = makePage(1, [
        ...tahapanHeader(1, 1, { period }),
        ...dates.map((date, index) =>
          tahapanRow(686 - index * 16, date, `TRANSAKSI ${index + 1}`, {
            cbg: '0000',
            mutation: '10,000.00',
          }),
        ),
      ]);
      return parseBca([page])[0];
    };

    const desember = shortStatement('DESEMBER 2026', ['28/12', '02/01']);
    expect(desember?.rows.map((row) => row.date)).toEqual(['2026-12-28', '2027-01-02']);
    expect(desember?.warnings).toEqual([]);

    const januari = shortStatement('JANUARI 2027', ['28/12', '02/01']);
    expect(januari?.rows.map((row) => row.date)).toEqual(['2026-12-28', '2027-01-02']);
    expect(januari?.warnings).toEqual([]);

    const range = shortStatement('DESEMBER 2026 - JANUARI 2027', ['28/12', '02/01']);
    expect(range?.rows.map((row) => row.date)).toEqual(['2026-12-28', '2027-01-02']);

    const outside = shortStatement('NOVEMBER 2026', ['02/12']);
    expect(outside?.rows).toEqual([]);
    expect(
      outside?.warnings.some(
        (warning) => warning.code === 'invalid-date' && /year|period/i.test(warning.message),
      ),
    ).toBe(true);
  });

  it('mendeteksi BCA dari kalimat catatan, bukan hanya judul atau nama bank', () => {
    const [statement] = parseBca(
      novemberTahapanPages({
        title: null,
        note: 'Catatan: Laporan mutasi rekening tagihan BCA ini adalah bukti transaksi nasabah.',
      }),
    );
    expect(statement).toBeDefined();
    expect(statement?.rows).toHaveLength(6);
    expect(statement?.warnings).toEqual([]);

    const foreign = makePage(1, [
      ...tahapanHeader(1, 1, {
        note: 'Catatan: Dokumen ini milik bank lain.',
        title: 'LAPORAN REKENING KORAN',
      }),
      tahapanRow(686, '02/11', 'TRANSFER KE BCA', { cbg: '1234', mutation: '10,000.00 DB' }),
    ]);
    expect(parseBca([foreign])).toEqual([]);
  });

  it('tidak membaca kode CBG atau angka di dalam keterangan sebagai nominal atau tanggal', () => {
    const page = makePage(1, [
      ...tahapanHeader(1, 1),
      tahapanRow(686, '02/11', 'TRSF E-BANKING DB 0201/WS0001 REF 123456', {
        cbg: '9876',
        mutation: '1,234.00 DB',
        balance: '8,766.00',
        extra: [run('998877', 240)],
      }),
    ]);

    const [statement] = parseBca([page]);

    expect(statement?.warnings).toEqual([]);
    expect(statement?.rows).toHaveLength(1);
    expect(statement?.rows[0]).toMatchObject({
      date: '2026-11-02',
      description: 'TRSF E-BANKING DB 0201/WS0001 REF 123456 998877',
      kind: 'debit',
      amount: { minor: -123400, currency: 'IDR' },
      balance: { minor: 876600, currency: 'IDR' },
      pages: [1],
    });
  });

  it('membaca footer ringkasan yang ditulis dalam satu baris gabungan', () => {
    const page = makePage(1, [
      ...tahapanHeader(1, 1, { period: 'NOVEMBER 2026' }),
      tahapanRow(686, '02/11', 'SETORAN TUNAI', {
        cbg: '0000',
        mutation: '100,000.00',
        balance: '1,100,000.00',
      }),
      {
        y: 640,
        runs: [
          run(
            'SALDO AWAL : 1,000,000.00   MUTASI CR : 100,000.00   MUTASI DB : 0.00   SALDO AKHIR : 1,100,000.00   JUMLAH TRANSAKSI : 1',
            40,
          ),
        ],
      },
    ]);

    const [statement] = parseBca([page]);

    expect(statement?.openingBalance?.minor).toBe(100000000);
    expect(statement?.closingBalance?.minor).toBe(110000000);
    expect(statement?.totals).toEqual({
      credit: { minor: 10000000, currency: 'IDR' },
      debit: { minor: 0, currency: 'IDR' },
      transactionCount: 1,
    });
    expect(statement?.warnings).toEqual([]);
    expect(validate(statement!)).toEqual([]);
  });

  it('memberi peringatan bila ringkasan footer muncul lagi dengan nilai berbeda', () => {
    const page = makePage(1, [
      ...tahapanHeader(1, 1),
      tahapanRow(686, '02/11', 'SETORAN TUNAI', { cbg: '0000', mutation: '100,000.00' }),
      ...tahapanSummary(600, [
        { label: 'SALDO AWAL', value: '1,000.00' },
        { label: 'SALDO AWAL', value: '2,000.00' },
      ]),
    ]);

    const [statement] = parseBca([page]);

    expect(statement?.openingBalance?.minor).toBe(100000);
    expect(
      statement?.warnings.some(
        (warning) => warning.code === 'balance-mismatch' && /differs/.test(warning.message),
      ),
    ).toBe(true);
  });

  it('membaca DB sebagai kolom tanda terpisah dengan saldo awal bertanggal tanpa label', () => {
    const page = makePage(1, [
      { y: 800, runs: [run('REKENING TAHAPAN', 30)] },
      { y: 788, runs: [run('PERIODE : NOVEMBER 2026', 30)] },
      { y: 776, runs: [run('MATA UANG : IDR', 30)] },
      { y: 764, runs: [run('BCA berhak melakukan koreksi', 30)] },
      {
        y: 740,
        runs: [
          run('TANGGAL', 30),
          run('KETERANGAN', 100),
          run('CBG', 280),
          run('MUTASI', 375),
          run('DB', 430),
          run('SALDO', 505),
        ],
      },
      { y: 716, runs: [run('01/11', 30), run('1,000.00', 505)] },
      {
        y: 702,
        runs: [
          run('02/11', 30),
          run('BIAYA', 100),
          run('0001', 280),
          run('100.00', 375),
          run('DB', 430),
          run('900.00', 505),
        ],
      },
      {
        y: 688,
        runs: [
          run('03/11', 30),
          run('TRANSFER MASUK', 100),
          run('0001', 280),
          run('300.00', 375),
          run('1,200.00', 505),
        ],
      },
    ]);

    const [statement] = parseBca([page]);

    expect(statement).toBeDefined();
    expect(statement?.openingBalance).toEqual({ minor: 100000, currency: 'IDR' });
    expect(statement?.closingBalance).toEqual({ minor: 120000, currency: 'IDR' });
    expect(statement?.rows).toHaveLength(2);
    expect(
      statement?.rows.map((row) => [
        row.date,
        row.description,
        row.kind,
        row.amount.minor,
        row.balance?.minor,
      ]),
    ).toEqual([
      ['2026-11-02', 'BIAYA', 'debit', -10000, 90000],
      ['2026-11-03', 'TRANSFER MASUK', 'credit', 30000, 120000],
    ]);
    expect(statement?.warnings).toEqual([]);
    expect(validate(statement!)).toEqual([]);
  });

  it('mengenali penanda DB yang terpisah di kolom tanda setelah nominal', () => {
    const page = makePage(1, [
      ...tahapanHeader(1, 1),
      {
        y: 686,
        runs: [
          run('02/11', T.date),
          run('BIAYA ADMINISTRASI', T.description),
          rightRun('0000', T.cbgRight),
          rightRun('35,000.00', 430),
          run('DB', 490),
        ],
      },
      ...tahapanSummary(600, [
        { label: 'MUTASI CR', value: '0.00' },
        { label: 'MUTASI DB', value: '35,000.00' },
        { label: 'JUMLAH TRANSAKSI', value: '1' },
      ]),
    ]);

    const [statement] = parseBca([page]);

    expect(statement?.rows).toHaveLength(1);
    expect(statement?.rows[0]).toMatchObject({
      kind: 'debit',
      amount: { minor: -3500000, currency: 'IDR' },
      description: 'BIAYA ADMINISTRASI',
    });
    expect(statement?.warnings).toEqual([]);
    expect(validate(statement!).map((warning) => warning.code)).toEqual(['balance-unverified']);
  });

  it('tetap membaca kolom MUTASI saat kolom SALDO tidak tersedia', () => {
    const headerWithoutSaldo = tahapanHeader(1, 1).map((line) =>
      line.y === 714
        ? { ...line, runs: line.runs.filter((entry) => entry.text !== 'SALDO') }
        : line,
    );
    const page = makePage(1, [
      ...headerWithoutSaldo,
      {
        y: 686,
        runs: [
          run('02/11', T.date),
          run('SETORAN TUNAI', T.description),
          rightRun('0000', T.cbgRight),
          rightRun('100,000.00', T.mutasiRight),
        ],
      },
      {
        y: 670,
        runs: [
          run('03/11', T.date),
          run('BIAYA ADMINISTRASI', T.description),
          rightRun('0000', T.cbgRight),
          rightRun('10,000.00 DB', T.mutasiRight),
        ],
      },
    ]);

    const [statement] = parseBca([page]);

    expect(
      statement?.rows.map((row) => [row.date, row.kind, row.amount.minor, row.balance]),
    ).toEqual([
      ['2026-11-02', 'credit', 10000000, undefined],
      ['2026-11-03', 'debit', -1000000, undefined],
    ]);
    expect(statement?.warnings).toEqual([]);
  });

  it('menggabungkan baris lanjutan TANGGAL :dd/mm pada halaman yang sama ke transaksi sebelumnya', () => {
    const page = makePage(1, [
      ...tahapanHeader(1, 1),
      tahapanRow(686, '02/11', 'TRSF E-BANKING DB 0201/WS0001', {
        cbg: '1234',
        mutation: '100,000.00 DB',
        balance: '900,000.00',
      }),
      tahapanText(670, 'TANGGAL :02/11'),
      tahapanText(654, 'KETERANGAN TAMBAHAN BARIS KEDUA'),
      tahapanText(638, 'REF 445566'),
      tahapanRow(622, '03/11', 'SETORAN TUNAI', {
        cbg: '0000',
        mutation: '50,000.00',
        balance: '950,000.00',
      }),
    ]);

    const [statement] = parseBca([page]);

    expect(statement?.rows).toHaveLength(2);
    expect(statement?.rows[0]).toMatchObject({
      date: '2026-11-02',
      description:
        'TRSF E-BANKING DB 0201/WS0001 TANGGAL :02/11 KETERANGAN TAMBAHAN BARIS KEDUA REF 445566',
      pages: [1],
      amount: { minor: -10000000, currency: 'IDR' },
      balance: { minor: 90000000, currency: 'IDR' },
    });
    expect(statement?.rows[1]).toMatchObject({ date: '2026-11-03', pages: [1] });
    expect(statement?.warnings).toEqual([]);
  });

  it('mengambil PERIODE dari baris header, bukan dari kata periode di kalimat catatan', () => {
    const [statement] = parseBca(
      novemberTahapanPages({
        note: 'Catatan: Laporan periode laporan ini adalah bukti mutasi rekening tagihan BCA. Hubungi 1500888.',
      }),
    );

    expect(statement?.rows).toHaveLength(6);
    expect(statement?.rows[0]?.date).toBe('2026-11-02');
    expect(statement?.warnings).toEqual([]);
  });

  it('membaca MATA UANG : USD pada varian REKENING TAHAPAN tanpa mencampur dengan IDR', () => {
    const page = makePage(1, [
      ...tahapanHeader(1, 1, { currency: 'USD' }),
      tahapanRow(686, '02/11', 'ONLINE PURCHASE', {
        cbg: '0000',
        mutation: '12.34 DB',
        balance: '987.66',
      }),
      ...tahapanSummary(600, [
        { label: 'SALDO AWAL', value: '1,000.00' },
        { label: 'MUTASI CR', value: '0.00' },
        { label: 'MUTASI DB', value: '12.34' },
        { label: 'SALDO AKHIR', value: '987.66' },
        { label: 'JUMLAH TRANSAKSI', value: '1' },
      ]),
    ]);

    const [statement] = parseBca([page]);

    expect(statement?.currency).toBe('USD');
    expect(statement?.rows[0]?.amount).toEqual({ minor: -1234, currency: 'USD' });
    expect(statement?.rows[0]?.balance).toEqual({ minor: 98766, currency: 'USD' });
    expect(statement?.openingBalance).toEqual({ minor: 100000, currency: 'USD' });
    expect(statement?.totals).toEqual({
      credit: { minor: 0, currency: 'USD' },
      debit: { minor: 1234, currency: 'USD' },
      transactionCount: 1,
    });
    expect(statement?.warnings).toEqual([]);
    expect(validate(statement!)).toEqual([]);
  });

  it('mempertahankan baris lanjutan VA yang berulang lintas halaman dan membuang placeholder serta footer berulang', () => {
    const page1 = makePage(1, [
      ...tahapanHeader(1, 2, { period: 'JANUARI 2026' }),
      tahapanRow(686, '01/01', 'SALDO AWAL', { balance: '1,000,000.00' }),
      tahapanRow(670, '01/01', 'TRSF E-BANKING DB', {
        extra: [run('0101/FTFVA/WS95271', 194)],
        mutation: '100,000.00 DB',
        balance: '900,000.00',
      }),
      tahapanText(658, '70001/GO-PAY TOPUP', 194),
      tahapanText(646, '-', 194),
      tahapanText(634, '-', 194),
      tahapanText(622, '081200000000', 194),
      tahapanRow(606, '01/01', 'TRSF E-BANKING DB', {
        extra: [run('0101/FTFVA/WS95271', 194)],
        mutation: '100,000.00 DB',
      }),
      tahapanText(594, '39358/OVO NABUNG', 194),
      tahapanText(582, '-', 194),
      tahapanText(570, '-', 194),
      tahapanText(558, '081200000000', 194),
      { y: 40, runs: [run('BERSAMBUNG KE HALAMAN BERIKUTNYA', 40)] },
    ]);
    const page2 = makePage(2, [
      ...tahapanHeader(2, 2, { period: 'JANUARI 2026' }),
      tahapanRow(686, '15/01', 'TRSF E-BANKING DB', {
        extra: [run('1501/FTFVA/WS95271', 194)],
        mutation: '50,000.00 DB',
        balance: '750,000.00',
      }),
      tahapanText(674, '70001/GO-PAY TOPUP', 194),
      tahapanText(662, '-', 194),
      tahapanText(650, '-', 194),
      tahapanText(638, '081200000000', 194),
      tahapanRow(622, '16/01', 'BI-FAST DB', {
        extra: [run('TRANSFER', 194)],
        mutation: '50,000.00 DB',
        balance: '700,000.00',
      }),
      tahapanText(610, 'BCA DIGITAL', 194),
      tahapanText(598, 'CABANG UTAMA FIKTIF', 194),
      ...tahapanSummary(560, [
        { label: 'SALDO AWAL', value: '1,000,000.00' },
        { label: 'MUTASI CR', value: '0.00' },
        { label: 'MUTASI DB', value: '300,000.00' },
        { label: 'SALDO AKHIR', value: '700,000.00' },
        { label: 'JUMLAH TRANSAKSI', value: '4' },
      ]),
      { y: 40, runs: [run('BERSAMBUNG KE HALAMAN BERIKUTNYA', 40)] },
    ]);

    const [statement] = parseBca([page1, page2]);

    expect(statement).toBeDefined();
    expect(statement?.warnings).toEqual([]);
    expect(statement?.rows.map((row) => row.description)).toEqual([
      'TRSF E-BANKING DB 0101/FTFVA/WS95271 70001/GO-PAY TOPUP 081200000000',
      'TRSF E-BANKING DB 0101/FTFVA/WS95271 39358/OVO NABUNG 081200000000',
      'TRSF E-BANKING DB 1501/FTFVA/WS95271 70001/GO-PAY TOPUP 081200000000',
      'BI-FAST DB TRANSFER BCA DIGITAL CABANG UTAMA FIKTIF',
    ]);
    expect(statement?.rows[1]?.balance).toBeUndefined();
    expect(validate(statement!)).toEqual([]);
  });

  it('tidak membuang nomor tujuan 12 digit saat kolom CBG tidak tercantum di header', () => {
    const headerWithoutCbg = tahapanHeader(1, 1, { period: 'JANUARI 2026' }).map((line) =>
      line.y === 714 ? { ...line, runs: line.runs.filter((entry) => entry.text !== 'CBG') } : line,
    );
    const page = makePage(1, [
      ...headerWithoutCbg,
      tahapanRow(686, '01/01', 'TRSF E-BANKING DB', {
        extra: [run('0101/FTFVA/WS95271', 194)],
        mutation: '100,000.00 DB',
        balance: '900,000.00',
      }),
      tahapanText(674, '39358/OVO NABUNG', 194),
      tahapanText(662, '081200000000', 250),
    ]);

    const [statement] = parseBca([page]);

    expect(statement?.warnings).toEqual([]);
    expect(statement?.rows[0]?.description).toBe(
      'TRSF E-BANKING DB 0101/FTFVA/WS95271 39358/OVO NABUNG 081200000000',
    );
  });

  it('menghasilkan metadata transferDestination ternormalisasi untuk baris virtual account FTFVA', () => {
    const page = makePage(1, [
      ...tahapanHeader(1, 1, { period: 'JANUARI 2026' }),
      tahapanRow(686, '01/01', 'TRSF E-BANKING DB', {
        extra: [run('0101/FTFVA/WS95271', 194)],
        mutation: '100,000.00 DB',
        balance: '900,000.00',
      }),
      tahapanText(674, '39358/OVO NABUNG', 194),
      tahapanText(662, '081200000000', 194),
      tahapanRow(646, '02/01', 'TRSF E-BANKING DB', {
        extra: [run('0201/FTFVA/WS95271', 194)],
        mutation: '50,000.00 DB',
        balance: '850,000.00',
      }),
      tahapanText(634, '39358/OVO NABUNG', 194),
      tahapanRow(618, '03/01', 'BI-FAST DB', {
        extra: [run('TRANSFER KE REKENING CONTOH', 194)],
        mutation: '25,000.00 DB',
        balance: '825,000.00',
      }),
    ]);

    const [statement] = parseBca([page]);

    expect(statement?.rows[0]?.transferDestination).toEqual({
      kind: 'virtual-account',
      label: '39358/OVO NABUNG 081200000000',
      externalId: 'VA:39358:081200000000',
    });
    expect(statement?.rows[1]?.transferDestination).toEqual({
      kind: 'virtual-account',
      label: '39358/OVO NABUNG',
    });
    expect(statement?.rows[2]?.transferDestination).toBeUndefined();
  });
});
