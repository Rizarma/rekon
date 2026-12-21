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
 * Adapter laporan rekening Jenius susunan baru (format-baru), berdiri sendiri:
 * - blok diawali `Subrekening · XXX`;
 * - tabel berkolom Tanggal/Keterangan/Nominal/Saldo dengan satu kolom nominal bertanda.
 */

const NEW_HEADER_TOKENS = ['TANGGAL', 'KETERANGAN', 'NOMINAL', 'SALDO'] as const;
// Penanda kolom format lama hanya untuk mendeteksi dokumen yang memuat kedua format (ambigu).
const OLD_CONFLICT_TOKENS = ['TANGGAL', 'KETERANGAN', 'DEBIT', 'KREDIT', 'SALDO'] as const;
const COMBINED_HEADING = /^(.+?)\s*·\s*([A-Z]{3})$/;
// Baris ringkasan portofolio seperti "Kartu Kredit Tertaut · IDR" tidak boleh dianggap blok.
const SUMMARY_ACCOUNT_REJECT = /\b(?:Tertaut|Portofolio|Ringkasan|Total|Kartu\s+Kredit)\b/i;
const EDGE_TOLERANCE = 4;

interface NewAnchors {
  nominalX?: number;
  balanceX?: number;
}

type NewBand = 'description' | 'nominal' | 'balance' | 'unknown';

interface NewLineContent {
  texts: string[];
  nominal?: Money;
  balance?: Money;
  fatal: boolean;
}

interface NewBlock {
  account: string;
  currency: CurrencyCode;
  opening?: Money;
  closing?: Money;
  rows: Row[];
  warnings: Warning[];
}

interface NewDraft {
  block: NewBlock;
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

function isNewColumnHeader(line: TextLine): boolean {
  return hasTokens(line, NEW_HEADER_TOKENS);
}

function hasNewColumns(pages: Page[]): boolean {
  return pages.some((page) => page.lines.some((line) => isNewColumnHeader(line)));
}

function hasConflictingOldColumns(pages: Page[]): boolean {
  return pages.some((page) => page.lines.some((line) => hasTokens(line, OLD_CONFLICT_TOKENS)));
}

export function isJeniusNewStatement(pages: Page[]): boolean {
  return isJeniusAccountStatement(pages) && hasNewColumns(pages);
}

export function detectJeniusNewVariant(pages: Page[]): JeniusVariantDetection {
  const newColumns = hasNewColumns(pages);
  const oldColumns = hasConflictingOldColumns(pages);
  if (newColumns && oldColumns)
    return { status: 'ambiguous', variants: ['format-lama', 'format-baru'] };
  if (newColumns) return { status: 'variant', variant: 'format-baru' };
  if (oldColumns) return { status: 'variant', variant: 'format-lama' };
  return { status: 'variant', variant: 'format-baru' };
}

function updateAnchors(line: TextLine, anchors: NewAnchors): void {
  for (const run of line.runs) {
    const label = run.text
      .trim()
      .toUpperCase()
      .replace(/[:.=]+$/g, '');
    if (label === 'NOMINAL') anchors.nominalX = run.x;
    else if (label === 'SALDO') anchors.balanceX = run.x;
  }
}

/**
 * Kolom angka dicetak rata kanan. Batas antarkolom ditentukan dari tepi kanan
 * angka terhadap awal kolom berikutnya agar angka panjang tetap di kolomnya.
 */
function bandFor(rightEdge: number, anchors: NewAnchors): NewBand {
  if (anchors.nominalX === undefined || anchors.balanceX === undefined) return 'unknown';
  const bands: { x: number; band: 'nominal' | 'balance' }[] = [
    { x: anchors.nominalX, band: 'nominal' },
    { x: anchors.balanceX, band: 'balance' },
  ];
  bands.sort((a, b) => a.x - b.x);
  const first = bands[0];
  if (!first) return 'unknown';
  if (rightEdge < first.x - EDGE_TOLERANCE) return 'description';
  let chosen: NewBand = first.band;
  for (const entry of bands) {
    if (rightEdge >= entry.x - EDGE_TOLERANCE) chosen = entry.band;
  }
  return chosen;
}

function readNewLineContent(
  line: TextLine,
  datePrefixLength: number | null,
  anchors: NewAnchors,
  currency: CurrencyCode,
  pageNumber: number,
  warn: Warn,
): NewLineContent {
  const texts: string[] = [];
  let nominal: Money | undefined;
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

    if (band === 'balance') {
      const magnitude = money(Math.abs(value.minor), currency);
      if (balance) {
        warn('unparsed-line', `Saldo ganda pada halaman ${pageNumber} diabaikan.`, pageNumber);
      } else {
        balance = magnitude;
      }
    } else if (nominal) {
      fail(
        'unparsed-line',
        `Satu baris halaman ${pageNumber} memuat lebih dari satu nominal mutasi.`,
      );
    } else {
      // Nominal bertanda: negatif mengurangi saldo (debit), positif menambah (kredit).
      nominal = value;
    }
  }

  return {
    texts,
    ...(nominal ? { nominal } : {}),
    ...(balance ? { balance } : {}),
    fatal,
  };
}

function nextNonEmptyLine(lines: TextLine[], startIndex: number): TextLine | undefined {
  for (let index = startIndex; index < lines.length; index += 1) {
    const candidate = lines[index];
    if (candidate && candidate.text.trim()) return candidate;
  }
  return undefined;
}

/**
 * Membaca laporan rekening Jenius susunan baru. Setiap kombinasi
 * (subrekening × mata uang) menjadi Statement sendiri; ringkasan portofolio
 * dan saldo kartu tertaut diabaikan.
 */
export function parseNew(pages: Page[]): Statement[] {
  if (!isJeniusNewStatement(pages)) return [];
  const detection = detectJeniusNewVariant(pages);
  if (detection.status !== 'variant' || detection.variant !== 'format-baru') return [];

  const periodInfo = parseJeniusPeriod(allText(pages));
  const blocks = new Map<string, NewBlock>();
  const order: NewBlock[] = [];
  const looseWarnings: Warning[] = [];
  let anchors: NewAnchors = {};
  let currentBlock: NewBlock | null = null;
  let currentDraft: NewDraft | null = null;
  let inSummary = false;

  const makeWarn =
    (target: NewBlock | null): Warn =>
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
    block: NewBlock,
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

      // Heading blok format baru: "Subrekening · XXX".
      const combined = COMBINED_HEADING.exec(trimmed);
      const account = combined?.[1]?.trim() ?? '';
      const headingCurrency = (combined?.[2] ?? '').toUpperCase();
      const looksLikeHeading =
        Boolean(combined) && isLikelyAccountName(account) && !SUMMARY_ACCOUNT_REJECT.test(account);

      if (inSummary) {
        // Di dalam Ringkasan Portofolio, hanya heading blok sungguhan (diikuti baris
        // header kolom tabel) yang mengakhiri mode ringkasan. Baris seperti
        // "Kartu Kredit Tertaut · IDR" tetap diabaikan sebagai baris ringkasan.
        const nextLine = nextNonEmptyLine(lines, index + 1);
        if (looksLikeHeading && nextLine && isNewColumnHeader(nextLine)) {
          switchBlock(account, headingCurrency);
          inSummary = false;
        }
        continue;
      }

      if (looksLikeHeading) {
        switchBlock(account, headingCurrency);
        continue;
      }

      if (isNewColumnHeader(line)) {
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
        const content = readNewLineContent(
          line,
          dateMatch[0].length,
          anchors,
          currentBlock.currency,
          page.number,
          makeWarn(currentBlock),
        );
        const kind: MutationKind | undefined = content.nominal
          ? content.nominal.minor < 0
            ? 'debit'
            : 'credit'
          : undefined;
        currentDraft = {
          block: currentBlock,
          date: parsedDate,
          descriptionParts: [...content.texts],
          ...(kind ? { kind } : {}),
          ...(content.nominal ? { amount: content.nominal } : {}),
          ...(content.balance ? { balance: content.balance } : {}),
          pages: [page.number],
          invalid: content.fatal,
          page: page.number,
        };
        continue;
      }

      if (currentDraft) {
        const draft = currentDraft;
        const content = readNewLineContent(
          line,
          null,
          anchors,
          draft.block.currency,
          page.number,
          makeWarn(draft.block),
        );
        const contributed =
          content.texts.length > 0 ||
          content.nominal !== undefined ||
          content.balance !== undefined ||
          content.fatal;
        if (!contributed) continue;

        if (!draft.pages.includes(page.number)) draft.pages.push(page.number);
        draft.descriptionParts.push(...content.texts);
        draft.invalid = draft.invalid || content.fatal;

        if (content.nominal) {
          if (draft.amount) {
            draft.invalid = true;
            makeWarn(draft.block)(
              'unparsed-line',
              `Baris lanjutan halaman ${page.number} memuat nominal tambahan untuk transaksi yang sama.`,
              page.number,
            );
          } else {
            draft.amount = content.nominal;
            draft.kind = content.nominal.minor < 0 ? 'debit' : 'credit';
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
        const stray = readNewLineContent(
          line,
          null,
          anchors,
          currentBlock.currency,
          page.number,
          makeWarn(currentBlock),
        );
        const hasStrayNumbers = stray.nominal !== undefined || stray.balance !== undefined;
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
      variant: 'format-baru',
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
        variant: 'format-baru',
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

export const jeniusNewAdapter: StatementAdapter = {
  id: 'jenius-rekening-format-baru',
  label: 'Jenius',
  matches: isJeniusNewStatement,
  detectVariant: detectJeniusNewVariant,
  parse: parseNew,
};
