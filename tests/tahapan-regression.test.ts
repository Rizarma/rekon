import { describe, expect, it } from 'vitest';

import { isBcaStatement, parseBca } from '../src/adapters/bca';
import type { Page } from '../src/model';
import { validate } from '../src/validate';
import { makePage, run, type LineSpec, type RunSpec } from './support/pages';

const CHAR_WIDTH = 4.5;
const OPENING_MINOR = 500_000_000;
const PAGE_COUNT = 9;

function rightRun(text: string, rightEdge: number): RunSpec {
  const width = text.length * CHAR_WIDTH;
  return { text, x: rightEdge - width, width };
}

function moneyText(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const absolute = Math.abs(minor);
  const integer = Math.floor(absolute / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = String(absolute % 100).padStart(2, '0');
  return `${sign}${integer}.${fraction}`;
}

interface ContinuationSpec {
  text?: string;
  number?: string;
}

interface SyntheticTxn {
  day: string;
  descA: string;
  descB?: string;
  cbg: string;
  amountMinor: number;
  markerMode: 'none' | 'inline' | 'separate' | 'explicit-cr';
  showBalance: boolean;
  continuation: ContinuationSpec[];
}

const DESCRIPTION_PAIRS: { a: string; b?: string }[] = [
  { a: 'SETORAN TUNAI FIKTIF', b: 'KANTOR KAS FIKTIF' },
  { a: 'TRANSFER KE BANK BCA', b: 'REF FIKTIF 778899' },
  { a: 'BIAYA ADMINISTRASI FIKTIF' },
  { a: 'PEMBAYARAN LISTRIK FIKTIF', b: 'IDPEL 1234509876' },
  { a: 'TRANSFER MASUK FIKTIF', b: 'REF 554433' },
  { a: 'TARIK TUNAI FIKTIF' },
  { a: 'PEMBELIAN FIKTIF', b: 'MERCHANT FIKTIF 01' },
  { a: 'BUNGA FIKTIF' },
  { a: 'PAJAK FIKTIF' },
];

const SYNTHETIC_TXNS: SyntheticTxn[] = Array.from({ length: 27 }, (_, index) => {
  const pair = DESCRIPTION_PAIRS[index % DESCRIPTION_PAIRS.length] ?? { a: 'TRANSAKSI FIKTIF' };
  const isCredit = index % 4 === 0;
  const continuation: ContinuationSpec[] =
    index === 1
      ? [{ text: 'TANGGAL :03/11' }, { text: 'KETERANGAN LANJUTAN FIKTIF' }, { number: '998877' }]
      : index === 10
        ? [{ number: '445566' }]
        : index === 19
          ? [{ text: 'CATATAN FIKTIF MULTIBARIS' }]
          : [];
  return {
    day: String(index + 2).padStart(2, '0'),
    descA: pair.a,
    ...(pair.b ? { descB: pair.b } : {}),
    cbg: ['0001', '0456', '0000'][index % 3] ?? '0000',
    amountMinor: isCredit ? 12_500_000 + index * 175_000 : -(4_500_000 + index * 750_000),
    markerMode: isCredit
      ? index === 8
        ? 'explicit-cr'
        : 'none'
      : index % 2 === 0
        ? 'inline'
        : 'separate',
    showBalance: index % 3 === 0 || index === 26,
    continuation,
  };
});

function expectedDescription(txn: SyntheticTxn): string {
  return [
    txn.descA,
    ...(txn.descB ? [txn.descB] : []),
    ...txn.continuation.map((line) => line.text ?? line.number ?? ''),
  ].join(' ');
}

interface NinePageFixture {
  pages: Page[];
  openingMinor: number;
  closingMinor: number;
  creditTotalMinor: number;
  debitTotalMinor: number;
  creditCount: number;
  debitCount: number;
}

interface NinePageOptions {
  title?: string;
  footerCreditCount?: number;
  footerDebitCount?: number;
  footerCreditTotalMinor?: number;
  footerDebitTotalMinor?: number;
  footerClosingMinor?: number;
}

function buildNinePageFixture(options: NinePageOptions = {}): NinePageFixture {
  let running = OPENING_MINOR;
  let creditTotalMinor = 0;
  let debitTotalMinor = 0;
  let creditCount = 0;
  let debitCount = 0;
  const balances = new Map<number, number>();

  SYNTHETIC_TXNS.forEach((txn, index) => {
    running += txn.amountMinor;
    if (txn.amountMinor > 0) {
      creditTotalMinor += txn.amountMinor;
      creditCount += 1;
    } else {
      debitTotalMinor += -txn.amountMinor;
      debitCount += 1;
    }
    if (txn.showBalance) balances.set(index, running);
  });
  const closingMinor = running;
  const title = options.title ?? 'REKENING TAHAPAN';

  const preamble = (pageNumber: number): LineSpec[] => [
    { y: 796, runs: [run(title, 202)] },
    { y: 774, runs: [run('Dokumen fiktif untuk pengujian', 30)] },
    {
      y: 754,
      runs: [
        run('Keterangan fiktif', 31),
        run('NO. REKENING', 324),
        run(':', 417),
        { text: '0000000000', x: 435, width: 49 },
      ],
    },
    { y: 742, runs: [run('Tanggal Cetak', 31), run(':', 436), { text: '9', x: 445, width: 4 }] },
    { y: 730, runs: [run('Alamat fiktif 99/99/2026', 31)] },
    { y: 723, runs: [run('PERIODE', 324), run(':', 417), run('NOVEMBER 2026', 435)] },
    {
      y: 706,
      runs: [run('Nama Fiktif', 31), run('MATA UANG', 324), run(':', 417), run('IDR', 435)],
    },
    {
      y: 597,
      runs: [
        run('TANGGAL', 33),
        run('KETERANGAN', 164),
        run('CBG', 308),
        run('MUTASI', 380),
        run('SALDO', 501),
      ],
    },
    { y: 35, runs: [run(`Halaman ${pageNumber} dari ${PAGE_COUNT}`, 400)] },
  ];

  const pages: Page[] = [];
  for (let pageIndex = 0; pageIndex < PAGE_COUNT; pageIndex += 1) {
    const pageNumber = pageIndex + 1;
    const lines = preamble(pageNumber);
    let nextY = 576;

    if (pageNumber === 1) {
      lines.push({
        y: 576,
        runs: [run('01/11', 44), run('SALDO AWAL', 89), rightRun(moneyText(OPENING_MINOR), 569)],
      });
      nextY = 532;
    }

    for (let slot = 0; slot < 3; slot += 1) {
      const index = pageIndex * 3 + slot;
      const txn = SYNTHETIC_TXNS[index];
      if (!txn) continue;
      const rowY = nextY;

      const runs: RunSpec[] = [run(`${txn.day}/11`, 44), run(txn.descA, 89)];
      if (txn.descB) runs.push(run(txn.descB, 194));
      runs.push(run(txn.cbg, 308));

      const amountText = moneyText(Math.abs(txn.amountMinor));
      if (txn.markerMode === 'separate') {
        runs.push(rightRun(amountText, 436));
        runs.push(run('DB', 442));
      } else if (txn.markerMode === 'inline') {
        runs.push(rightRun(`${amountText} DB`, 480));
      } else if (txn.markerMode === 'explicit-cr') {
        runs.push(rightRun(`${amountText} CR`, 480));
      } else {
        runs.push(rightRun(amountText, 436));
      }

      const balance = balances.get(index);
      if (balance !== undefined) runs.push(rightRun(moneyText(balance), 569));
      lines.push({ y: rowY, runs });

      let continuationY = rowY - 12;
      for (const continuation of txn.continuation) {
        lines.push(
          continuation.number !== undefined
            ? { y: continuationY, runs: [run(continuation.number, 194)] }
            : { y: continuationY, runs: [run(continuation.text ?? '', 194)] },
        );
        continuationY -= 12;
      }
      nextY -= 52;
    }

    if (pageNumber === PAGE_COUNT) {
      const summaryY = 380;
      lines.push(
        {
          y: summaryY,
          runs: [run('SALDO AWAL', 209), run(':', 265), run(moneyText(OPENING_MINOR), 323)],
        },
        {
          y: summaryY - 14,
          runs: [
            run('MUTASI CR', 209),
            run(':', 265),
            run(moneyText(options.footerCreditTotalMinor ?? creditTotalMinor), 320),
            run(String(options.footerCreditCount ?? creditCount), 412),
          ],
        },
        {
          y: summaryY - 28,
          runs: [
            run('MUTASI DB', 209),
            run(':', 265),
            run(moneyText(options.footerDebitTotalMinor ?? debitTotalMinor), 315),
            run(String(options.footerDebitCount ?? debitCount), 408),
          ],
        },
        {
          y: summaryY - 42,
          runs: [
            run('SALDO AKHIR', 209),
            run(':', 265),
            run(moneyText(options.footerClosingMinor ?? closingMinor), 325),
          ],
        },
      );
    }

    pages.push(makePage(pageNumber, lines));
  }

  return {
    pages,
    openingMinor: OPENING_MINOR,
    closingMinor,
    creditTotalMinor,
    debitTotalMinor,
    creditCount,
    debitCount,
  };
}

describe('Tahapan: regresi laporan 9 halaman tanpa penanda bank di header', () => {
  it('mengenali laporan dari judul, header kolom, periode, mata uang, dan footer ringkasan', () => {
    const fixture = buildNinePageFixture();

    expect(isBcaStatement(fixture.pages)).toBe(true);
    const [statement] = parseBca(fixture.pages);
    expect(statement).toBeDefined();
    expect(statement?.provider).toBe('BCA');
    expect(statement?.variant).toBe('rekening-tahapan');
    expect(statement?.account).toBe('Rekening Tahapan •••• 0000');
    expect(statement?.currency).toBe('IDR');
  });

  it('membaca seluruh transaksi lintas 9 halaman tanpa warning parsing dan total footer yang cocok', () => {
    const fixture = buildNinePageFixture();

    const [statement] = parseBca(fixture.pages);

    expect(statement?.warnings).toEqual([]);
    expect(statement?.rows).toHaveLength(27);
    expect(statement?.rows.filter((row) => row.kind === 'credit')).toHaveLength(
      fixture.creditCount,
    );
    expect(statement?.rows.filter((row) => row.kind === 'debit')).toHaveLength(fixture.debitCount);
    expect(statement?.rows.filter((row) => row.kind === 'credit')).toHaveLength(7);
    expect(statement?.rows.filter((row) => row.kind === 'debit')).toHaveLength(20);

    const rowsPerPage = new Map<number, number>();
    for (const row of statement?.rows ?? []) {
      expect(row.pages).toHaveLength(1);
      const page = row.pages[0] ?? 0;
      rowsPerPage.set(page, (rowsPerPage.get(page) ?? 0) + 1);
    }
    expect([...rowsPerPage.keys()].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect([...rowsPerPage.values()]).toEqual([3, 3, 3, 3, 3, 3, 3, 3, 3]);

    expect(statement?.openingBalance).toEqual({ minor: 500_000_000, currency: 'IDR' });
    expect(statement?.closingBalance).toEqual({ minor: 311_950_000, currency: 'IDR' });
    expect(statement?.closingBalance?.minor).toBe(fixture.closingMinor);
    expect(statement?.totals).toEqual({
      credit: { minor: fixture.creditTotalMinor, currency: 'IDR' },
      debit: { minor: fixture.debitTotalMinor, currency: 'IDR' },
      creditCount: 7,
      debitCount: 20,
    });
    expect(statement?.totals?.transactionCount).toBeUndefined();
    expect(validate(statement!)).toEqual([]);
  });

  it('mempertahankan transaksi terakhir di 8 batas halaman walau metadata header halaman berikutnya memuat angka', () => {
    const fixture = buildNinePageFixture();
    const [statement] = parseBca(fixture.pages);
    const rows = statement?.rows ?? [];

    expect(statement?.warnings).toEqual([]);
    expect(rows).toHaveLength(27);
    // Halaman 2..9 diawali preamble berisi angka di rentang kolom mutasi.
    // Transaksi terakhir tiap halaman 1..8 tidak boleh tercemar preamble itu.
    for (let page = 1; page <= 8; page += 1) {
      const index = page * 3 - 1;
      const txn = SYNTHETIC_TXNS[index];
      if (!txn) throw new Error('Fixture transaksi sintetis tidak lengkap.');
      const row = rows[index];
      expect(row).toBeDefined();
      expect(row?.date).toBe(`2026-11-${txn.day}`);
      expect(row?.description).toBe(expectedDescription(txn));
      expect(row?.description).not.toMatch(
        /HALAMAN|NO\.?\s*REKENING|TANGGAL CETAK|PERIODE|MATA UANG|REKENING TAHAPAN/i,
      );
      expect(row?.kind).toBe(txn.amountMinor > 0 ? 'credit' : 'debit');
      expect(row?.amount).toEqual({ minor: txn.amountMinor, currency: 'IDR' });
      expect(row?.pages).toEqual([page]);
    }
    expect(rows.every((row) => row.pages.length === 1)).toBe(true);
  });

  it('mengabaikan preamble berulang, CBG, angka di keterangan, dan menggabungkan baris lanjutan', () => {
    const fixture = buildNinePageFixture();

    const [statement] = parseBca(fixture.pages);
    const rows = statement?.rows ?? [];

    expect(rows[0]).toEqual({
      date: '2026-11-02',
      description: 'SETORAN TUNAI FIKTIF KANTOR KAS FIKTIF',
      kind: 'credit',
      amount: { minor: 12_500_000, currency: 'IDR' },
      balance: { minor: 512_500_000, currency: 'IDR' },
      pages: [1],
    });
    expect(rows[1]).toEqual({
      date: '2026-11-03',
      description:
        'TRANSFER KE BANK BCA REF FIKTIF 778899 TANGGAL :03/11 KETERANGAN LANJUTAN FIKTIF 998877',
      kind: 'debit',
      amount: { minor: -5_250_000, currency: 'IDR' },
      pages: [1],
    });
    expect(rows[2]).toMatchObject({
      date: '2026-11-04',
      description: 'BIAYA ADMINISTRASI FIKTIF',
      kind: 'debit',
      amount: { minor: -6_000_000, currency: 'IDR' },
      pages: [1],
    });
    expect(rows[2]?.balance).toBeUndefined();
    expect(rows[3]).toMatchObject({
      date: '2026-11-05',
      kind: 'debit',
      amount: { minor: -6_750_000, currency: 'IDR' },
      balance: { minor: 494_500_000, currency: 'IDR' },
    });
    expect(rows[8]).toMatchObject({
      kind: 'credit',
      amount: { minor: 13_900_000, currency: 'IDR' },
    });
    expect(rows[10]?.description).toBe('TRANSFER KE BANK BCA REF FIKTIF 778899 445566');
    expect(rows[19]?.description).toBe(
      'TRANSFER KE BANK BCA REF FIKTIF 778899 CATATAN FIKTIF MULTIBARIS',
    );
    expect(rows[26]).toEqual({
      date: '2026-11-28',
      description: 'PAJAK FIKTIF',
      kind: 'debit',
      amount: { minor: -24_000_000, currency: 'IDR' },
      balance: { minor: 311_950_000, currency: 'IDR' },
      pages: [9],
    });
  });

  it('menandai jumlah transaksi kredit di footer yang tidak cocok tanpa menyembunyikan warning', () => {
    const fixture = buildNinePageFixture({ footerCreditCount: 8 });

    const [statement] = parseBca(fixture.pages);

    expect(statement?.warnings).toEqual([]);
    expect(statement?.rows).toHaveLength(27);
    const warnings = validate(statement!);
    expect(warnings.map((warning) => warning.code)).toEqual(['count-mismatch']);
    expect(warnings[0]?.message).toContain('credit');
    expect(warnings[0]?.message).toContain('8');
    expect(warnings[0]?.message).toContain('7');
  });

  it('menandai total mutasi debit di footer yang tidak cocok', () => {
    const base = buildNinePageFixture();
    const fixture = buildNinePageFixture({
      footerDebitTotalMinor: base.debitTotalMinor + 100,
    });

    const [statement] = parseBca(fixture.pages);

    expect(statement?.warnings).toEqual([]);
    const warnings = validate(statement!);
    expect(warnings.map((warning) => warning.code)).toEqual(['total-mismatch']);
    expect(warnings[0]?.message).toContain('debit');
  });

  it('menolak laporan bank lain dengan header kolom, periode, dan footer mirip', () => {
    const fixture = buildNinePageFixture({ title: 'LAPORAN REKENING KORAN' });

    expect(isBcaStatement(fixture.pages)).toBe(false);
    expect(parseBca(fixture.pages)).toEqual([]);
  });

  it('menolak bank lain tanpa footer ringkasan walau header kolomnya sama', () => {
    const page = makePage(1, [
      { y: 796, runs: [run('LAPORAN REKENING KORAN', 202)] },
      { y: 723, runs: [run('PERIODE', 324), run(':', 417), run('NOVEMBER 2026', 435)] },
      {
        y: 706,
        runs: [run('Nama Fiktif', 31), run('MATA UANG', 324), run(':', 417), run('IDR', 435)],
      },
      {
        y: 597,
        runs: [
          run('TANGGAL', 33),
          run('KETERANGAN', 164),
          run('CBG', 308),
          run('MUTASI', 380),
          run('SALDO', 501),
        ],
      },
      {
        y: 576,
        runs: [
          run('02/11', 44),
          run('TRANSFER KE BANK BCA', 89),
          run('0001', 308),
          rightRun('100.00 DB', 480),
          rightRun('900.00', 569),
        ],
      },
    ]);

    expect(isBcaStatement([page])).toBe(false);
    expect(parseBca([page])).toEqual([]);
  });
});
