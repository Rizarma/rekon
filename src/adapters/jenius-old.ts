import {
  formatMoney,
  money,
  parseMoney,
  type CurrencyCode,
  type Money,
  type MutationKind,
  type Page,
  type Row,
  type Statement,
  type TextLine,
  type Warning,
  type WarningCode,
} from '../model';
import type { StatementAdapter } from './registry';
import {
  DATE_PREFIX,
  IGNORED_LINE_PATTERNS,
  PORTFOLIO_HEADING,
  SALDO_LINE,
  allText,
  buildIsoDate,
  describe,
  isJeniusAccountStatement,
  isLikelyAccountName,
  lineTokens,
  looksLikeAmount,
  makeWarning,
  normalizeLine,
  parseJeniusPeriod,
  parseStatementAmount,
  type JeniusVariantDetection,
  type Warn,
} from './jenius-shared';

/**
 * Adapter laporan rekening Jenius susunan lama (format-lama), berdiri sendiri:
 * - blok diawali nama subrekening lalu baris `Mata Uang : XXX`;
 * - tabel berkolom Tanggal/Keterangan/Debit/Kredit/Saldo (debit & kredit terpisah).
 */

const OLD_HEADER_TOKENS = ['TANGGAL', 'KETERANGAN', 'DEBIT', 'KREDIT', 'SALDO'] as const;
// Penanda kolom format baru hanya untuk mendeteksi dokumen yang memuat kedua format (ambigu).
const NEW_CONFLICT_TOKENS = ['TANGGAL', 'KETERANGAN', 'NOMINAL', 'SALDO'] as const;
const CURRENCY_LINE = /^Mata\s+Uang\s*[:=]\s*([A-Z]{3})$/i;
const EDGE_TOLERANCE = 4;

interface OldAnchors {
  debitX?: number;
  creditX?: number;
  balanceX?: number;
}

type OldBand = 'description' | 'debit' | 'credit' | 'balance' | 'unknown';

interface OldLineContent {
  texts: string[];
  debit?: Money;
  credit?: Money;
  balance?: Money;
  fatal: boolean;
}

interface OldBlock {
  account: string;
  currency: CurrencyCode;
  opening?: Money;
  closing?: Money;
  rows: Row[];
  warnings: Warning[];
}

interface OldDraft {
  block: OldBlock;
  date: string;
  descriptionParts: string[];
  kind?: MutationKind;
  amount?: Money;
  balance?: Money;
  pages: number[];
  invalid: boolean;
  page: number;
}

function hasTokens(line: TextLine, required: readonly string[]): boolean {
  const tokens = lineTokens(line);
  if (tokens.length !== required.length) return false;
  return required.every((token) => tokens.includes(token));
}

function isOldColumnHeader(line: TextLine): boolean {
  return hasTokens(line, OLD_HEADER_TOKENS);
}

function hasOldColumns(pages: Page[]): boolean {
  return pages.some((page) => page.lines.some((line) => isOldColumnHeader(line)));
}

function hasConflictingNewColumns(pages: Page[]): boolean {
  return pages.some((page) => page.lines.some((line) => hasTokens(line, NEW_CONFLICT_TOKENS)));
}

export function isJeniusOldStatement(pages: Page[]): boolean {
  return isJeniusAccountStatement(pages) && hasOldColumns(pages);
}

export function detectJeniusOldVariant(pages: Page[]): JeniusVariantDetection {
  const oldColumns = hasOldColumns(pages);
  const newColumns = hasConflictingNewColumns(pages);
  if (oldColumns && newColumns)
    return { status: 'ambiguous', variants: ['format-lama', 'format-baru'] };
  if (oldColumns) return { status: 'variant', variant: 'format-lama' };
  if (newColumns) return { status: 'variant', variant: 'format-baru' };
  return { status: 'variant', variant: 'format-lama' };
}

function updateAnchors(line: TextLine, anchors: OldAnchors): void {
  for (const run of line.runs) {
    const label = run.text
      .trim()
      .toUpperCase()
      .replace(/[:.=]+$/g, '');
    if (label === 'DEBIT') anchors.debitX = run.x;
    else if (label === 'KREDIT') anchors.creditX = run.x;
    else if (label === 'SALDO') anchors.balanceX = run.x;
  }
}

/**
 * Kolom angka dicetak rata kanan. Batas antarkolom ditentukan dari tepi kanan
 * angka terhadap awal kolom berikutnya, bukan dari titik tengah teks, sehingga
 * angka panjang di bawah header pendek tetap masuk kolom yang benar.
 */
function bandFor(rightEdge: number, anchors: OldAnchors): OldBand {
  if (
    anchors.debitX === undefined ||
    anchors.creditX === undefined ||
    anchors.balanceX === undefined
  ) {
    return 'unknown';
  }
  const bands: { x: number; band: 'debit' | 'credit' | 'balance' }[] = [
    { x: anchors.debitX, band: 'debit' },
    { x: anchors.creditX, band: 'credit' },
    { x: anchors.balanceX, band: 'balance' },
  ];
  bands.sort((a, b) => a.x - b.x);
  const first = bands[0];
  if (!first) return 'unknown';
  if (rightEdge < first.x - EDGE_TOLERANCE) return 'description';
  let chosen: OldBand = first.band;
  for (const entry of bands) {
    if (rightEdge >= entry.x - EDGE_TOLERANCE) chosen = entry.band;
  }
  return chosen;
}

function readOldLineContent(
  line: TextLine,
  datePrefixLength: number | null,
  anchors: OldAnchors,
  currency: CurrencyCode,
  pageNumber: number,
  warn: Warn,
): OldLineContent {
  const texts: string[] = [];
  let debit: Money | undefined;
  let credit: Money | undefined;
  let balance: Money | undefined;
  let fatal = false;
  let stripPrefixPending = datePrefixLength !== null;

  const fail = (code: WarningCode, message: string): void => {
    fatal = true;
    warn(code, message, pageNumber);
  };

  for (const run of line.runs) {
    let text = run.text.trim();
    if (!text) continue;

    if (stripPrefixPending) {
      stripPrefixPending = false;
      const prefixLength = datePrefixLength ?? 0;
      if (prefixLength > 0 && text.length >= prefixLength) {
        text = text.slice(prefixLength).trim();
      }
      if (!text) continue;
    }

    const band = bandFor(run.x + run.width, anchors);
    if (band === 'description') {
      texts.push(text);
      continue;
    }
    if (!looksLikeAmount(text)) {
      texts.push(text);
      continue;
    }
    if (band === 'unknown') {
      fail(
        'unparsed-line',
        `Nominal pada halaman ${pageNumber} berada di luar kolom mutasi yang dikenali.`,
      );
      continue;
    }

    const value = parseMoney(text, currency);
    if (!value) {
      if (band === 'balance') {
        warn(
          'invalid-amount',
          `Saldo "${text}" pada halaman ${pageNumber} tidak dapat dibaca dan diabaikan.`,
          pageNumber,
        );
      } else {
        fail('invalid-amount', `Nominal "${text}" pada halaman ${pageNumber} tidak dapat dibaca.`);
      }
      continue;
    }

    const magnitude = money(Math.abs(value.minor), currency);
    if (band === 'balance') {
      if (balance) {
        warn('unparsed-line', `Saldo ganda pada halaman ${pageNumber} diabaikan.`, pageNumber);
      } else {
        balance = magnitude;
      }
    } else if (debit || credit) {
      fail(
        'unparsed-line',
        `Satu baris halaman ${pageNumber} memuat lebih dari satu nominal debit/kredit.`,
      );
    } else if (band === 'debit') {
      debit = money(-magnitude.minor, currency);
    } else {
      credit = magnitude;
    }
  }

  return {
    texts,
    ...(debit ? { debit } : {}),
    ...(credit ? { credit } : {}),
    ...(balance ? { balance } : {}),
    fatal,
  };
}

/**
 * Membaca laporan rekening Jenius susunan lama. Setiap kombinasi
 * (subrekening × mata uang) menjadi Statement sendiri; ringkasan portofolio
 * dan saldo kartu tertaut diabaikan.
 */
export function parseOld(pages: Page[]): Statement[] {
  if (!isJeniusOldStatement(pages)) return [];
  const detection = detectJeniusOldVariant(pages);
  if (detection.status !== 'variant' || detection.variant !== 'format-lama') return [];

  const periodInfo = parseJeniusPeriod(allText(pages));
  const blocks = new Map<string, OldBlock>();
  const order: OldBlock[] = [];
  const looseWarnings: Warning[] = [];
  let anchors: OldAnchors = {};
  let currentBlock: OldBlock | null = null;
  let currentDraft: OldDraft | null = null;
  let inSummary = false;

  const makeWarn =
    (target: OldBlock | null): Warn =>
    (code, message, page) => {
      const warning = makeWarning(code, message, page);
      if (target) target.warnings.push(warning);
      else looseWarnings.push(warning);
    };

  const finalize = (): void => {
    const draft = currentDraft;
    if (!draft) return;
    currentDraft = null;
    if (draft.invalid) return;
    if (!draft.kind || !draft.amount) {
      const label = describe(draft.descriptionParts) || 'tanpa keterangan';
      makeWarn(draft.block)(
        'missing-amount',
        `Transaksi "${label}" pada halaman ${draft.page} tidak memiliki nominal yang dapat dibaca; baris dilewati.`,
        draft.page,
      );
      return;
    }
    draft.block.rows.push({
      date: draft.date,
      description: describe(draft.descriptionParts),
      kind: draft.kind,
      amount: draft.amount,
      ...(draft.balance ? { balance: draft.balance } : {}),
      pages: [...draft.pages].sort((a, b) => a - b),
    });
  };

  const switchBlock = (account: string, currency: CurrencyCode): void => {
    const key = `${account}\u0000${currency}`;
    let block = blocks.get(key);
    if (!block) {
      if (currentBlock) finalize();
      block = { account, currency, rows: [], warnings: [] };
      blocks.set(key, block);
      order.push(block);
    } else if (currentBlock && currentBlock !== block) {
      finalize();
    }
    currentBlock = block;
    anchors = {};
  };

  const assignBalance = (
    block: OldBlock,
    field: 'opening' | 'closing',
    value: Money,
    pageNumber: number,
  ): void => {
    const existing = block[field];
    if (existing) {
      if (existing.minor !== value.minor || existing.currency !== value.currency) {
        const name = field === 'opening' ? 'awal' : 'akhir';
        makeWarn(block)(
          'balance-mismatch',
          `Saldo ${name} pada halaman ${pageNumber} (${formatMoney(value)}) berbeda dari yang sudah tercatat (${formatMoney(existing)}); nilai pertama dipakai.`,
          pageNumber,
        );
      }
      return;
    }
    block[field] = value;
  };

  pages.forEach((page) => {
    const lines = page.lines;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!line) continue;
      const trimmed = normalizeLine(line.text);
      if (!trimmed) continue;

      if (PORTFOLIO_HEADING.test(trimmed)) {
        finalize();
        inSummary = true;
        continue;
      }

      // Heading blok format lama: nama subrekening lalu baris "Mata Uang : XXX".
      let nextIndex = index + 1;
      while (nextIndex < lines.length && !(lines[nextIndex]?.text.trim() ?? '')) {
        nextIndex += 1;
      }
      const nextTrimmed = normalizeLine(lines[nextIndex]?.text ?? '');
      const currencyMatch = CURRENCY_LINE.exec(nextTrimmed);
      if (currencyMatch && isLikelyAccountName(trimmed)) {
        switchBlock(trimmed, (currencyMatch[1] ?? '').toUpperCase());
        inSummary = false;
        index = nextIndex;
        continue;
      }

      if (inSummary) continue;

      if (isOldColumnHeader(line)) {
        updateAnchors(line, anchors);
        continue;
      }

      if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) continue;

      const saldoMatch = SALDO_LINE.exec(trimmed);
      if (saldoMatch) {
        finalize();
        if (!currentBlock) continue;
        const label = saldoMatch[1] ?? '';
        const rawValue = (saldoMatch[2] ?? '').trim();
        const amount = parseStatementAmount(rawValue, currentBlock.currency);
        if (!amount) {
          makeWarn(currentBlock)(
            'invalid-amount',
            `Nilai "${label}" pada halaman ${page.number} tidak dapat dibaca: "${rawValue}".`,
            page.number,
          );
          continue;
        }
        if (/awal/i.test(label)) assignBalance(currentBlock, 'opening', amount, page.number);
        else assignBalance(currentBlock, 'closing', amount, page.number);
        continue;
      }

      const dateMatch = DATE_PREFIX.exec(trimmed);
      if (dateMatch) {
        finalize();
        if (!currentBlock) {
          makeWarn(null)(
            'unparsed-line',
            `Baris bertanggal pada halaman ${page.number} berada di luar blok rekening dan diabaikan.`,
            page.number,
          );
          continue;
        }
        const parsedDate = buildIsoDate(
          Number(dateMatch[3]),
          Number(dateMatch[2]),
          Number(dateMatch[1]),
        );
        if (!parsedDate) {
          makeWarn(currentBlock)(
            'invalid-date',
            `Tanggal "${dateMatch[0]}" pada halaman ${page.number} bukan tanggal kalender yang valid; baris dilewati.`,
            page.number,
          );
          continue;
        }
        const content = readOldLineContent(
          line,
          dateMatch[0].length,
          anchors,
          currentBlock.currency,
          page.number,
          makeWarn(currentBlock),
        );
        const kind: MutationKind | undefined = content.debit
          ? 'debit'
          : content.credit
            ? 'credit'
            : undefined;
        const amount = content.debit ?? content.credit;
        currentDraft = {
          block: currentBlock,
          date: parsedDate,
          descriptionParts: [...content.texts],
          ...(kind ? { kind } : {}),
          ...(amount ? { amount } : {}),
          ...(content.balance ? { balance: content.balance } : {}),
          pages: [page.number],
          invalid: content.fatal,
          page: page.number,
        };
        continue;
      }

      if (currentDraft) {
        const draft = currentDraft;
        const content = readOldLineContent(
          line,
          null,
          anchors,
          draft.block.currency,
          page.number,
          makeWarn(draft.block),
        );
        const contributed =
          content.texts.length > 0 ||
          content.debit !== undefined ||
          content.credit !== undefined ||
          content.balance !== undefined ||
          content.fatal;
        if (!contributed) continue;

        if (!draft.pages.includes(page.number)) draft.pages.push(page.number);
        draft.descriptionParts.push(...content.texts);
        draft.invalid = draft.invalid || content.fatal;

        const incomingKind: MutationKind | undefined = content.debit
          ? 'debit'
          : content.credit
            ? 'credit'
            : undefined;
        const incomingAmount = content.debit ?? content.credit;
        if (content.debit && content.credit) {
          draft.invalid = true;
          makeWarn(draft.block)(
            'unparsed-line',
            `Baris lanjutan halaman ${page.number} memuat lebih dari satu nominal mutasi.`,
            page.number,
          );
        } else if (incomingAmount && incomingKind) {
          if (draft.amount) {
            draft.invalid = true;
            makeWarn(draft.block)(
              'unparsed-line',
              `Baris lanjutan halaman ${page.number} memuat nominal tambahan untuk transaksi yang sama.`,
              page.number,
            );
          } else {
            draft.amount = incomingAmount;
            draft.kind = incomingKind;
          }
        }
        if (content.balance) {
          if (draft.balance) {
            draft.invalid = true;
            makeWarn(draft.block)(
              'unparsed-line',
              `Baris lanjutan halaman ${page.number} memuat saldo tambahan untuk transaksi yang sama.`,
              page.number,
            );
          } else {
            draft.balance = content.balance;
          }
        }
        continue;
      }

      if (currentBlock) {
        const stray = readOldLineContent(
          line,
          null,
          anchors,
          currentBlock.currency,
          page.number,
          makeWarn(currentBlock),
        );
        const hasStrayNumbers =
          stray.debit !== undefined || stray.credit !== undefined || stray.balance !== undefined;
        if (hasStrayNumbers || stray.fatal) {
          makeWarn(currentBlock)(
            'unparsed-line',
            `Baris pada halaman ${page.number} memuat nominal di luar transaksi dan diabaikan.`,
            page.number,
          );
        }
      }
    }
  });
  finalize();

  const statements: Statement[] = order.map((block) => {
    const lastRow = block.rows[block.rows.length - 1];
    const closing = block.closing ?? lastRow?.balance;
    return {
      provider: 'Jenius',
      variant: 'format-lama',
      currency: block.currency,
      account: block.account,
      ...(periodInfo ? { period: periodInfo } : {}),
      ...(block.opening ? { openingBalance: block.opening } : {}),
      ...(closing ? { closingBalance: closing } : {}),
      rows: block.rows,
      warnings: block.warnings,
    };
  });

  if (statements.length === 0) {
    return [
      {
        provider: 'Jenius',
        variant: 'format-lama',
        currency: 'IDR',
        ...(periodInfo ? { period: periodInfo } : {}),
        rows: [],
        warnings: looseWarnings,
      },
    ];
  }
  if (looseWarnings.length > 0) statements[0]?.warnings.unshift(...looseWarnings);
  return statements;
}

export const jeniusOldAdapter: StatementAdapter = {
  id: 'jenius-rekening-format-lama',
  label: 'Jenius',
  matches: isJeniusOldStatement,
  detectVariant: detectJeniusOldVariant,
  parse: parseOld,
};
