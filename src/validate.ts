import {
  formatMinor,
  formatMoney,
  money,
  type Money,
  type Row,
  type Statement,
  type Warning,
} from './model';

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

type OverflowNote = () => void;

function magnitude(amount: Money): bigint {
  const minor = BigInt(amount.minor);
  return minor < 0n ? -minor : minor;
}

function safeMoney(minor: bigint, currency: string, noteOverflow: OverflowNote): Money | undefined {
  if (minor < MIN_SAFE_BIGINT || minor > MAX_SAFE_BIGINT) {
    noteOverflow();
    return undefined;
  }
  return money(Number(minor), currency);
}

function overflowWarning(): Warning {
  return {
    code: 'amount-overflow',
    severity: 'warning',
    message:
      'Some amount calculations in this report exceed the safe integer limit; oversized details are hidden rather than rounded.',
  };
}

function rowMismatch(
  row: Row,
  expectedMinor: bigint,
  actualMinor: bigint,
  currency: string,
  noteOverflow: OverflowNote,
): Warning {
  const page = row.pages[0];
  const expected = safeMoney(expectedMinor, currency, noteOverflow);
  const actual = safeMoney(actualMinor, currency, noteOverflow);
  const difference = safeMoney(actualMinor - expectedMinor, currency, noteOverflow);
  return {
    code: 'balance-mismatch',
    severity: 'warning',
    message: `The balance on ${row.date} should be ${formatMinor(expectedMinor, currency)}, but is recorded as ${formatMinor(actualMinor, currency)}.`,
    ...(page !== undefined ? { page } : {}),
    ...(expected ? { expected } : {}),
    ...(actual ? { actual } : {}),
    ...(difference ? { difference } : {}),
  };
}

function stepBalance(running: bigint, amountMinor: bigint, isCard: boolean): bigint {
  // Kartu kredit: pembelian/bunga/biaya (debit, nominal negatif) menambah tagihan,
  // pelunasan (kredit, nominal positif) mengurangi tagihan.
  return isCard ? running - amountMinor : running + amountMinor;
}

function checkBalanceChain(
  rows: Row[],
  openingMinor: bigint | undefined,
  currency: string,
  noteOverflow: OverflowNote,
  isCard: boolean,
): Warning[] {
  const warnings: Warning[] = [];

  if (openingMinor === undefined) {
    const startIndex = rows.findIndex((row) => row.balance !== undefined);
    const startBalance = rows[startIndex]?.balance;
    if (!startBalance) return warnings;

    let running = BigInt(startBalance.minor);
    for (let index = startIndex + 1; index < rows.length; index += 1) {
      const row = rows[index];
      if (!row) continue;
      const expected: bigint = stepBalance(running, BigInt(row.amount.minor), isCard);
      if (row.balance) {
        const actual = BigInt(row.balance.minor);
        if (actual !== expected) {
          warnings.push(rowMismatch(row, expected, actual, currency, noteOverflow));
        }
        running = actual;
      } else {
        running = expected;
      }
    }
    return warnings;
  }

  let running = openingMinor;
  for (const row of rows) {
    const expected: bigint = stepBalance(running, BigInt(row.amount.minor), isCard);
    if (row.balance) {
      const actual = BigInt(row.balance.minor);
      if (actual !== expected) {
        warnings.push(rowMismatch(row, expected, actual, currency, noteOverflow));
      }
      running = actual;
    } else {
      running = expected;
    }
  }

  return warnings;
}

/**
 * Pemeriksaan saldo. "Terverifikasi" hanya boleh terjadi bila saldo awal
 * diketahui, seluruh mutasi dijumlahkan, dan saldo akhir tersedia serta cocok:
 * saldo awal + seluruh mutasi = saldo akhir. Rantai saldo per baris dipakai
 * untuk mendeteksi selisih yang sudah bisa dibandingkan, tetapi rantai yang
 * lengkap sekalipun tidak dianggap terverifikasi tanpa saldo awal dan akhir.
 * Bila verifikasi lengkap tidak mungkin dilakukan, hasilnya ditandai
 * balance-unverified kecuali sudah ada balance-mismatch.
 *
 * Seluruh aritmetika memakai BigInt agar total di luar Number.MAX_SAFE_INTEGER
 * tidak melempar RangeError atau dibulatkan diam-diam. Nilai terstruktur yang
 * tidak muat di Money dihilangkan dan diberi peringatan amount-overflow.
 */
export function validate(statement: Statement): Warning[] {
  // Riwayat pesanan (perkiraan) bukan rekening bermutasi: tidak ada saldo yang direkonsiliasi.
  if (statement.kind === 'estimate') return [];
  const warnings: Warning[] = [];
  const { rows, currency } = statement;
  // Blok kartu kredit memakai saldo tagihan: pembelian menambah, pelunasan mengurangi.
  const isCard = statement.billing !== undefined;
  let amountOverflow = false;
  const noteOverflow: OverflowNote = () => {
    amountOverflow = true;
  };
  const pushOverflowWarning = (): void => {
    if (amountOverflow) warnings.push(overflowWarning());
  };

  if (rows.length === 0) {
    warnings.push({
      code: 'no-transactions',
      severity: 'warning',
      message: 'The report was recognized, but it contains no readable transactions.',
    });
    return warnings;
  }

  const opening = statement.openingBalance;
  const closing = statement.closingBalance;
  const totalDelta = rows.reduce((sum, row) => sum + BigInt(row.amount.minor), 0n);
  let verified = false;

  const declared = statement.totals;
  if (declared) {
    const computedCredit = rows
      .filter((row) => row.kind === 'credit')
      .reduce((sum, row) => sum + magnitude(row.amount), 0n);
    const computedDebit = rows
      .filter((row) => row.kind === 'debit')
      .reduce((sum, row) => sum + magnitude(row.amount), 0n);

    if (
      declared.credit &&
      (declared.credit.currency !== currency || BigInt(declared.credit.minor) !== computedCredit)
    ) {
      const expected = safeMoney(computedCredit, currency, noteOverflow);
      const difference =
        declared.credit.currency === currency
          ? safeMoney(BigInt(declared.credit.minor) - computedCredit, currency, noteOverflow)
          : undefined;
      warnings.push({
        code: 'total-mismatch',
        severity: 'warning',
        message: `The credit total in the summary (${formatMoney(declared.credit)}) does not match the readable rows (${formatMinor(computedCredit, currency)}).`,
        ...(expected ? { expected } : {}),
        actual: declared.credit,
        ...(difference ? { difference } : {}),
      });
    }
    if (
      declared.debit &&
      (declared.debit.currency !== currency || BigInt(declared.debit.minor) !== computedDebit)
    ) {
      const expected = safeMoney(computedDebit, currency, noteOverflow);
      const difference =
        declared.debit.currency === currency
          ? safeMoney(BigInt(declared.debit.minor) - computedDebit, currency, noteOverflow)
          : undefined;
      warnings.push({
        code: 'total-mismatch',
        severity: 'warning',
        message: `The debit total in the summary (${formatMoney(declared.debit)}) does not match the readable rows (${formatMinor(computedDebit, currency)}).`,
        ...(expected ? { expected } : {}),
        actual: declared.debit,
        ...(difference ? { difference } : {}),
      });
    }
    if (declared.transactionCount !== undefined && declared.transactionCount !== rows.length) {
      warnings.push({
        code: 'count-mismatch',
        severity: 'warning',
        message: `The summary lists ${declared.transactionCount} transactions, but ${rows.length} readable transactions were found.`,
      });
    }
    const creditRowCount = rows.filter((row) => row.kind === 'credit').length;
    if (declared.creditCount !== undefined && declared.creditCount !== creditRowCount) {
      warnings.push({
        code: 'count-mismatch',
        severity: 'warning',
        message: `The summary lists ${declared.creditCount} credit transactions, but ${creditRowCount} readable credit transactions were found.`,
      });
    }
    const debitRowCount = rows.filter((row) => row.kind === 'debit').length;
    if (declared.debitCount !== undefined && declared.debitCount !== debitRowCount) {
      warnings.push({
        code: 'count-mismatch',
        severity: 'warning',
        message: `The summary lists ${declared.debitCount} debit transactions, but ${debitRowCount} readable debit transactions were found.`,
      });
    }
  }

  if (opening && closing) {
    const closingMinor = BigInt(closing.minor);
    const expectedMinor = stepBalance(BigInt(opening.minor), totalDelta, isCard);
    if (expectedMinor !== closingMinor) {
      const expected = safeMoney(expectedMinor, currency, noteOverflow);
      const differenceMinor = closingMinor - expectedMinor;
      const difference = safeMoney(differenceMinor, currency, noteOverflow);
      warnings.push({
        code: 'balance-mismatch',
        severity: 'warning',
        message: isCard
          ? `The previous balance plus purchases, interest, and fees minus repayments gives ${formatMinor(expectedMinor, currency)}, but the closing balance is ${formatMoney(closing)}. Difference: ${formatMinor(differenceMinor, currency)}.`
          : `The opening balance plus all transactions gives ${formatMinor(expectedMinor, currency)}, but the closing balance is ${formatMoney(closing)}. Difference: ${formatMinor(differenceMinor, currency)}.`,
        ...(expected ? { expected } : {}),
        actual: closing,
        ...(difference ? { difference } : {}),
      });
      pushOverflowWarning();
      return warnings;
    }
    verified = true;
  }

  warnings.push(
    ...checkBalanceChain(
      rows,
      opening ? BigInt(opening.minor) : undefined,
      currency,
      noteOverflow,
      isCard,
    ),
  );

  if (!opening && closing) {
    const startIndex = rows.findIndex((row) => row.balance !== undefined);
    const startBalance = rows[startIndex]?.balance;
    if (startBalance) {
      const closingMinor = BigInt(closing.minor);
      let expectedMinor = BigInt(startBalance.minor);
      for (let index = startIndex + 1; index < rows.length; index += 1) {
        const row = rows[index];
        if (row) expectedMinor = stepBalance(expectedMinor, BigInt(row.amount.minor), isCard);
      }
      if (expectedMinor !== closingMinor) {
        const expected = safeMoney(expectedMinor, currency, noteOverflow);
        const differenceMinor = closingMinor - expectedMinor;
        const difference = safeMoney(differenceMinor, currency, noteOverflow);
        warnings.push({
          code: 'balance-mismatch',
          severity: 'warning',
          message: `The first row balance plus later transactions gives ${formatMinor(expectedMinor, currency)}, but the closing balance is ${formatMoney(closing)}.`,
          ...(expected ? { expected } : {}),
          actual: closing,
          ...(difference ? { difference } : {}),
        });
      }
    }
  }

  if (!verified && !warnings.some((warning) => warning.code === 'balance-mismatch')) {
    warnings.push({
      code: 'balance-unverified',
      severity: 'warning',
      message:
        'Balance data is missing or incomplete, so the balance check could not be completed.',
    });
  }

  pushOverflowWarning();
  return warnings;
}
