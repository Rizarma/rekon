import type { Page, TextLine, TextRun } from '../../src/model';

export interface RunSpec {
  text: string;
  x: number;
  width?: number;
}

export interface LineSpec {
  y: number;
  runs: RunSpec[];
}

const CHAR_WIDTH = 4.5;

const COLUMNS = {
  date: 40,
  description: 95,
  debit: 300,
  credit: 400,
  balance: 500,
  debitRight: 385,
  creditRight: 485,
  balanceRight: 585,
} as const;

export function run(text: string, x: number): RunSpec {
  return { text, x, width: text.length * CHAR_WIDTH };
}

function rightAligned(text: string, rightEdge: number): RunSpec {
  const width = text.length * CHAR_WIDTH;
  return { text, x: rightEdge - width, width };
}

function makeLine(y: number, runs: RunSpec[]): TextLine {
  const normalized: TextRun[] = runs
    .map((r) => ({
      text: r.text,
      x: r.x,
      width: r.width ?? r.text.length * CHAR_WIDTH,
    }))
    .sort((a, b) => a.x - b.x);
  return { y, text: normalized.map((r) => r.text).join(' '), runs: normalized };
}

export function makePage(number: number, lines: LineSpec[], width = 595, height = 842): Page {
  return {
    number,
    width,
    height,
    lines: lines.map((line) => makeLine(line.y, line.runs)).sort((a, b) => b.y - a.y),
  };
}

export function bcaHeader(
  pageNumber: number,
  totalPages: number,
  top = 800,
  currency = 'IDR',
): LineSpec[] {
  return [
    {
      y: top,
      runs: [
        run('PT BANK CENTRAL ASIA Tbk', 40),
        run(`Halaman ${pageNumber} dari ${totalPages}`, 480),
      ],
    },
    { y: top - 12, runs: [run('LAPORAN REKENING TAHAPAN', 40)] },
    { y: top - 30, runs: [run('No. Rekening : 0000000000', 40)] },
    { y: top - 42, runs: [run('Nama : NASABAH CONTOH', 40)] },
    { y: top - 54, runs: [run('Periode : 01/01/2026 - 31/01/2026', 40)] },
    { y: top - 66, runs: [run(`Mata Uang : ${currency}`, 40)] },
    {
      y: top - 90,
      runs: [
        run('Tanggal', COLUMNS.date),
        run('Keterangan', COLUMNS.description),
        run('Mutasi', 340),
        run('Saldo', COLUMNS.balance),
      ],
    },
    { y: top - 102, runs: [run('Debit', COLUMNS.debit), run('Kredit', COLUMNS.credit)] },
  ];
}

export interface AmountSpec {
  debit?: string;
  credit?: string;
  balance?: string;
}

export function bcaRow(
  y: number,
  date: string,
  description: string,
  amounts: AmountSpec = {},
): LineSpec {
  const runs: RunSpec[] = [run(date, COLUMNS.date), run(description, COLUMNS.description)];
  if (amounts.debit) runs.push(rightAligned(amounts.debit, COLUMNS.debitRight));
  if (amounts.credit) runs.push(rightAligned(amounts.credit, COLUMNS.creditRight));
  if (amounts.balance) runs.push(rightAligned(amounts.balance, COLUMNS.balanceRight));
  return { y, runs };
}

export function continuationRow(
  y: number,
  description: string,
  amounts: AmountSpec = {},
): LineSpec {
  const runs: RunSpec[] = [];
  if (description) runs.push(run(description, COLUMNS.description));
  if (amounts.debit) runs.push(rightAligned(amounts.debit, COLUMNS.debitRight));
  if (amounts.credit) runs.push(rightAligned(amounts.credit, COLUMNS.creditRight));
  if (amounts.balance) runs.push(rightAligned(amounts.balance, COLUMNS.balanceRight));
  return { y, runs };
}

const SEABANK_COLUMNS = {
  date: 40,
  description: 95,
  keluar: 318,
  keluarRight: 392,
  masuk: 420,
  masukRight: 494,
  saldo: 515,
  saldoRight: 588,
} as const;

export interface SeaBankAmountSpec {
  keluar?: string;
  masuk?: string;
  saldo?: string;
}

export interface SeaBankRowOptions {
  swappedColumns?: boolean;
}

function seaBankLayout(swappedColumns = false): {
  keluarX: number;
  keluarRight: number;
  masukX: number;
  masukRight: number;
} {
  return swappedColumns
    ? {
        keluarX: SEABANK_COLUMNS.masuk,
        keluarRight: SEABANK_COLUMNS.masukRight,
        masukX: SEABANK_COLUMNS.keluar,
        masukRight: SEABANK_COLUMNS.keluarRight,
      }
    : {
        keluarX: SEABANK_COLUMNS.keluar,
        keluarRight: SEABANK_COLUMNS.keluarRight,
        masukX: SEABANK_COLUMNS.masuk,
        masukRight: SEABANK_COLUMNS.masukRight,
      };
}

export function seaBankHeader(
  pageNumber: number,
  totalPages: number,
  options: {
    top?: number;
    currency?: string;
    period?: string | null;
    swappedColumns?: boolean;
    title?: string;
  } = {},
): LineSpec[] {
  const top = options.top ?? 800;
  const currency = options.currency ?? 'IDR';
  const period = options.period === undefined ? '01/01/2026 - 31/01/2026' : options.period;
  const title = options.title ?? 'LAPORAN REKENING TABUNGAN';
  const layout = seaBankLayout(options.swappedColumns === true);
  return [
    {
      y: top,
      runs: [
        run('PT BANK SEABANK INDONESIA Tbk', 40),
        run(`Halaman ${pageNumber} dari ${totalPages}`, 480),
      ],
    },
    { y: top - 14, runs: [run('SeaBank', 40)] },
    { y: top - 28, runs: [run(title, 40)] },
    { y: top - 42, runs: [run('No. Rekening : 0000000000', 40)] },
    { y: top - 54, runs: [run('Nama : NASABAH CONTOH', 40)] },
    ...(period === null ? [] : [{ y: top - 66, runs: [run(`Periode : ${period}`, 40)] }]),
    { y: top - 78, runs: [run(`Mata Uang : ${currency}`, 40)] },
    {
      y: top - 100,
      runs: [
        run('Tanggal', SEABANK_COLUMNS.date),
        run('Keterangan', SEABANK_COLUMNS.description),
        run('Keluar', layout.keluarX),
        run('Masuk', layout.masukX),
        run('Saldo', SEABANK_COLUMNS.saldo),
      ],
    },
  ];
}

export function seaBankRow(
  y: number,
  date: string,
  description: string,
  amounts: SeaBankAmountSpec = {},
  options: SeaBankRowOptions = {},
): LineSpec {
  const layout = seaBankLayout(options.swappedColumns === true);
  const runs: RunSpec[] = [run(date, SEABANK_COLUMNS.date)];
  if (description) runs.push(run(description, SEABANK_COLUMNS.description));
  if (amounts.keluar) runs.push(rightAligned(amounts.keluar, layout.keluarRight));
  if (amounts.masuk) runs.push(rightAligned(amounts.masuk, layout.masukRight));
  if (amounts.saldo) runs.push(rightAligned(amounts.saldo, SEABANK_COLUMNS.saldoRight));
  return { y, runs };
}

export function seaBankContinuation(
  y: number,
  description: string,
  amounts: SeaBankAmountSpec = {},
  options: SeaBankRowOptions = {},
): LineSpec {
  const line = seaBankRow(y, '', description, amounts, options);
  return { y, runs: line.runs.filter((entry) => entry.text !== '') };
}

export function seaBankText(y: number, text: string, x = SEABANK_COLUMNS.description): LineSpec {
  return { y, runs: [run(text, x)] };
}

export function seaBankSummary(y: number, label: string, value: string): LineSpec {
  return { y, runs: [run(label, 330), rightAligned(value, SEABANK_COLUMNS.saldoRight)] };
}
