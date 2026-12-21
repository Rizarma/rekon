import { formatMoney, money, type Money, type Row, type Statement, type Warning } from './model';

function rowMismatch(row: Row, expectedMinor: number, currency: string): Warning {
  const page = row.pages[0];
  return {
    code: 'balance-mismatch',
    severity: 'warning',
    message: `Saldo pada ${row.date} seharusnya ${formatMoney(money(expectedMinor, currency))}, tercatat ${formatMoney(row.balance ?? money(expectedMinor, currency))}.`,
    ...(page !== undefined ? { page } : {}),
  };
}

function checkBalanceChain(
  rows: Row[],
  openingMinor: number | undefined,
  currency: string,
): Warning[] {
  const warnings: Warning[] = [];

  if (openingMinor === undefined) {
    const startIndex = rows.findIndex((row) => row.balance !== undefined);
    const startBalance = rows[startIndex]?.balance?.minor;
    if (startBalance === undefined) return warnings;

    let running = startBalance;
    for (let index = startIndex + 1; index < rows.length; index += 1) {
      const row = rows[index];
      if (!row) continue;
      const expected: number = running + row.amount.minor;
      if (row.balance) {
        if (row.balance.minor !== expected) warnings.push(rowMismatch(row, expected, currency));
        running = row.balance.minor;
      } else {
        running = expected;
      }
    }
    return warnings;
  }

  let running = openingMinor;
  for (const row of rows) {
    const expected: number = running + row.amount.minor;
    if (row.balance) {
      if (row.balance.minor !== expected) warnings.push(rowMismatch(row, expected, currency));
      running = row.balance.minor;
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
 */
export function validate(statement: Statement): Warning[] {
  const warnings: Warning[] = [];
  const { rows, currency } = statement;

  if (rows.length === 0) {
    warnings.push({
      code: 'no-transactions',
      severity: 'warning',
      message: 'Laporan dikenali, tetapi tidak ada transaksi yang dapat dibaca.',
    });
    return warnings;
  }

  const opening = statement.openingBalance;
  const closing = statement.closingBalance;
  const totalDelta = rows.reduce((sum, row) => sum + row.amount.minor, 0);
  let verified = false;

  const declared = statement.totals;
  if (declared) {
    const computedCredit = rows
      .filter((row) => row.kind === 'credit')
      .reduce((sum, row) => sum + Math.abs(row.amount.minor), 0);
    const computedDebit = rows
      .filter((row) => row.kind === 'debit')
      .reduce((sum, row) => sum + Math.abs(row.amount.minor), 0);

    if (
      declared.credit &&
      (declared.credit.currency !== currency || declared.credit.minor !== computedCredit)
    ) {
      warnings.push({
        code: 'total-mismatch',
        severity: 'warning',
        message: `Total mutasi kredit pada ringkasan ${formatMoney(declared.credit)} tidak sama dengan jumlah baris terbaca ${formatMoney(money(computedCredit, currency))}.`,
      });
    }
    if (
      declared.debit &&
      (declared.debit.currency !== currency || declared.debit.minor !== computedDebit)
    ) {
      warnings.push({
        code: 'total-mismatch',
        severity: 'warning',
        message: `Total mutasi debit pada ringkasan ${formatMoney(declared.debit)} tidak sama dengan jumlah baris terbaca ${formatMoney(money(computedDebit, currency))}.`,
      });
    }
    if (declared.transactionCount !== undefined && declared.transactionCount !== rows.length) {
      warnings.push({
        code: 'count-mismatch',
        severity: 'warning',
        message: `Jumlah transaksi pada ringkasan ${declared.transactionCount} tidak sama dengan ${rows.length} transaksi yang terbaca.`,
      });
    }
    const creditRowCount = rows.filter((row) => row.kind === 'credit').length;
    if (declared.creditCount !== undefined && declared.creditCount !== creditRowCount) {
      warnings.push({
        code: 'count-mismatch',
        severity: 'warning',
        message: `Jumlah transaksi kredit pada ringkasan ${declared.creditCount} tidak sama dengan ${creditRowCount} transaksi kredit yang terbaca.`,
      });
    }
    const debitRowCount = rows.filter((row) => row.kind === 'debit').length;
    if (declared.debitCount !== undefined && declared.debitCount !== debitRowCount) {
      warnings.push({
        code: 'count-mismatch',
        severity: 'warning',
        message: `Jumlah transaksi debit pada ringkasan ${declared.debitCount} tidak sama dengan ${debitRowCount} transaksi debit yang terbaca.`,
      });
    }
  }

  if (opening && closing) {
    const expected = opening.minor + totalDelta;
    if (expected !== closing.minor) {
      warnings.push({
        code: 'balance-mismatch',
        severity: 'warning',
        message: `Saldo awal ditambah seluruh mutasi menghasilkan ${formatMoney(money(expected, currency))}, sedangkan saldo akhir tercatat ${formatMoney(closing)}. Selisih ${formatMoney(money(closing.minor - expected, currency))}.`,
      });
      return warnings;
    }
    verified = true;
  }

  warnings.push(...checkBalanceChain(rows, opening?.minor, currency));

  if (!opening && closing) {
    const startIndex = rows.findIndex((row) => row.balance !== undefined);
    const startBalance: Money | undefined = rows[startIndex]?.balance;
    if (startBalance) {
      let expected = startBalance.minor;
      for (let index = startIndex + 1; index < rows.length; index += 1) {
        const row = rows[index];
        if (row) expected += row.amount.minor;
      }
      if (expected !== closing.minor) {
        warnings.push({
          code: 'balance-mismatch',
          severity: 'warning',
          message: `Saldo baris pertama ditambah mutasi berikutnya menghasilkan ${formatMoney(money(expected, currency))}, sedangkan saldo akhir tercatat ${formatMoney(closing)}.`,
        });
      }
    }
  }

  if (!verified && !warnings.some((warning) => warning.code === 'balance-mismatch')) {
    warnings.push({
      code: 'balance-unverified',
      severity: 'warning',
      message:
        'Data saldo tidak tersedia atau tidak lengkap; pemeriksaan saldo belum dapat dilakukan.',
    });
  }

  return warnings;
}
