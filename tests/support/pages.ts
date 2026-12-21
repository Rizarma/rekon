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
