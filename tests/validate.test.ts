import { describe, expect, it } from 'vitest';

import { validate } from '../src/validate';
import type { Row, Statement } from '../src/model';

function row(overrides: Partial<Row> = {}): Row {
  return {
    date: '2026-01-02',
    description: 'CONTOH',
    kind: 'debit',
    amount: { minor: -25000000, currency: 'IDR' },
    balance: { minor: 75000000, currency: 'IDR' },
    pages: [1],
    ...overrides,
  };
}

function statement(overrides: Partial<Statement> = {}): Statement {
  return {
    provider: 'BCA',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    openingBalance: { minor: 100000000, currency: 'IDR' },
    closingBalance: { minor: 125000000, currency: 'IDR' },
    rows: [
      row(),
      row({
        kind: 'credit',
        amount: { minor: 50000000, currency: 'IDR' },
        balance: { minor: 125000000, currency: 'IDR' },
      }),
    ],
    warnings: [],
    ...overrides,
  };
}

describe('validate', () => {
  it('tidak memberi peringatan bila saldo awal + mutasi = saldo akhir', () => {
    expect(validate(statement())).toEqual([]);
  });

  it('menandai selisih saldo akhir dengan pesan yang menyebut nilai yang diharapkan dan tercatat', () => {
    const warnings = validate(statement({ closingBalance: { minor: 130000000, currency: 'IDR' } }));

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: 'balance-mismatch', severity: 'warning' });
    expect(warnings[0]?.message).toContain('Rp1.250.000,00');
    expect(warnings[0]?.message).toContain('Rp1.300.000,00');
  });

  it('menyertakan nilai diharapkan, tercatat, dan selisih pada peringatan selisih', () => {
    const closing = validate(statement({ closingBalance: { minor: 130000000, currency: 'IDR' } }));
    expect(closing[0]).toMatchObject({
      code: 'balance-mismatch',
      expected: { minor: 125000000, currency: 'IDR' },
      actual: { minor: 130000000, currency: 'IDR' },
      difference: { minor: 5000000, currency: 'IDR' },
    });

    const running = validate(
      statement({
        closingBalance: undefined,
        rows: [
          row({ balance: { minor: 70000000, currency: 'IDR' } }),
          row({
            kind: 'credit',
            amount: { minor: 50000000, currency: 'IDR' },
            balance: { minor: 120000000, currency: 'IDR' },
          }),
        ],
      }),
    );
    expect(running[0]).toMatchObject({
      code: 'balance-mismatch',
      expected: { minor: 75000000, currency: 'IDR' },
      actual: { minor: 70000000, currency: 'IDR' },
      difference: { minor: -5000000, currency: 'IDR' },
    });
    expect(running).toHaveLength(1);
  });

  it('menyertakan nilai diharapkan dan tercatat pada selisih total dengan mata uang berbeda', () => {
    const sameCurrency = validate(
      statement({ totals: { credit: { minor: 60000000, currency: 'IDR' } } }),
    );
    expect(sameCurrency[0]).toMatchObject({
      code: 'total-mismatch',
      expected: { minor: 50000000, currency: 'IDR' },
      actual: { minor: 60000000, currency: 'IDR' },
      difference: { minor: 10000000, currency: 'IDR' },
    });

    const differentCurrency = validate(
      statement({ totals: { credit: { minor: 50000000, currency: 'USD' } } }),
    );
    expect(differentCurrency[0]).toMatchObject({
      code: 'total-mismatch',
      expected: { minor: 50000000, currency: 'IDR' },
      actual: { minor: 50000000, currency: 'USD' },
    });
    expect(differentCurrency[0]?.difference).toBeUndefined();
  });

  it('memeriksa saldo berjalan per baris saat saldo akhir tidak tersedia', () => {
    const warnings = validate(
      statement({
        closingBalance: undefined,
        rows: [
          row({ balance: { minor: 70000000, currency: 'IDR' } }),
          row({
            kind: 'credit',
            amount: { minor: 50000000, currency: 'IDR' },
            balance: { minor: 120000000, currency: 'IDR' },
          }),
        ],
      }),
    );

    expect(warnings.some((warning) => warning.code === 'balance-mismatch')).toBe(true);
    expect(warnings.every((warning) => warning.page === 1 || warning.page === undefined)).toBe(
      true,
    );
  });

  it('menyatakan pemeriksaan saldo belum terverifikasi bila data saldo tidak cukup', () => {
    const warnings = validate(
      statement({
        openingBalance: undefined,
        closingBalance: undefined,
        rows: [row({ balance: undefined })],
      }),
    );

    expect(warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
    expect(warnings[0]?.message.toLowerCase()).toContain('missing');
  });

  it('menandai laporan yang dikenali tetapi tidak berisi transaksi', () => {
    const warnings = validate(
      statement({ rows: [], openingBalance: undefined, closingBalance: undefined }),
    );

    expect(warnings.map((warning) => warning.code)).toContain('no-transactions');
  });

  it('mencocokkan total mutasi CR, mutasi DB, dan jumlah transaksi footer dengan baris terbaca', () => {
    const ok = validate(
      statement({
        totals: {
          credit: { minor: 50000000, currency: 'IDR' },
          debit: { minor: 25000000, currency: 'IDR' },
          transactionCount: 2,
          creditCount: 1,
          debitCount: 1,
        },
      }),
    );
    expect(ok).toEqual([]);
  });

  it('menandai jumlah transaksi kredit dan debit footer yang tidak cocok', () => {
    const warnings = validate(
      statement({
        totals: {
          credit: { minor: 50000000, currency: 'IDR' },
          debit: { minor: 25000000, currency: 'IDR' },
          creditCount: 2,
          debitCount: 3,
        },
      }),
    );

    expect(warnings.map((warning) => warning.code)).toEqual(['count-mismatch', 'count-mismatch']);
    const creditWarning = warnings.find((warning) => warning.message.includes('credit'));
    expect(creditWarning?.message).toContain('2');
    expect(creditWarning?.message).toContain('1');
    const debitWarning = warnings.find((warning) => warning.message.includes('debit'));
    expect(debitWarning?.message).toContain('3');
    expect(debitWarning?.message).toContain('1');
  });

  it('menandai total mutasi dan jumlah transaksi footer yang tidak cocok dengan jelas', () => {
    const warnings = validate(
      statement({
        totals: {
          credit: { minor: 99900000, currency: 'IDR' },
          debit: { minor: 99900000, currency: 'IDR' },
          transactionCount: 9,
        },
      }),
    );

    expect(warnings.map((warning) => warning.code).sort()).toEqual([
      'count-mismatch',
      'total-mismatch',
      'total-mismatch',
    ]);
    const creditWarning = warnings.find((warning) => warning.message.includes('credit'));
    expect(creditWarning?.message).toContain('Rp999.000,00');
    expect(creditWarning?.message).toContain('Rp500.000,00');
    const debitWarning = warnings.find((warning) => warning.message.includes('debit'));
    expect(debitWarning?.message).toContain('Rp999.000,00');
    expect(debitWarning?.message).toContain('Rp250.000,00');
    const countWarning = warnings.find((warning) => warning.code === 'count-mismatch');
    expect(countWarning?.message).toContain('9');
    expect(countWarning?.message).toContain('2');
    expect(warnings.every((warning) => warning.severity === 'warning')).toBe(true);
  });

  it('melaporkan selisih total footer bersama selisih saldo tanpa saling menutupi', () => {
    const warnings = validate(
      statement({
        closingBalance: { minor: 130000000, currency: 'IDR' },
        totals: { credit: { minor: 60000000, currency: 'IDR' } },
      }),
    );

    expect(warnings.map((warning) => warning.code)).toEqual(
      expect.arrayContaining(['total-mismatch', 'balance-mismatch']),
    );
  });

  it('menandai belum terverifikasi bila baris terakhir tanpa saldo dan saldo akhir tidak tersedia', () => {
    const warnings = validate(
      statement({
        openingBalance: { minor: 100000, currency: 'IDR' },
        closingBalance: undefined,
        rows: [
          row({
            amount: { minor: -10000, currency: 'IDR' },
            balance: { minor: 90000, currency: 'IDR' },
          }),
          row({
            date: '2026-01-03',
            amount: { minor: -20000, currency: 'IDR' },
            balance: undefined,
          }),
        ],
      }),
    );

    expect(warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
    expect(warnings[0]?.message).toContain('could not be completed');
  });

  it('menandai belum terverifikasi untuk saldo baris dan saldo akhir tanpa saldo awal', () => {
    const warnings = validate(
      statement({
        openingBalance: undefined,
        closingBalance: { minor: 90000, currency: 'IDR' },
        rows: [
          row({
            amount: { minor: -10000, currency: 'IDR' },
            balance: { minor: 90000, currency: 'IDR' },
          }),
        ],
      }),
    );

    expect(warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
  });

  it('tetap belum terverifikasi tanpa saldo awal walau beberapa saldo baris berantai cocok dengan saldo akhir', () => {
    const rows = [
      row({
        amount: { minor: -10000, currency: 'IDR' },
        balance: { minor: 90000, currency: 'IDR' },
      }),
      row({
        date: '2026-01-03',
        amount: { minor: -20000, currency: 'IDR' },
        balance: { minor: 70000, currency: 'IDR' },
      }),
    ];

    const consistent = validate(
      statement({
        openingBalance: undefined,
        closingBalance: { minor: 70000, currency: 'IDR' },
        rows,
      }),
    );
    expect(consistent.map((warning) => warning.code)).toEqual(['balance-unverified']);

    const inconsistent = validate(
      statement({
        openingBalance: undefined,
        closingBalance: { minor: 60000, currency: 'IDR' },
        rows,
      }),
    );
    expect(inconsistent.some((warning) => warning.code === 'balance-mismatch')).toBe(true);
    expect(inconsistent.some((warning) => warning.code === 'balance-unverified')).toBe(false);
  });

  it('menandai belum terverifikasi bila saldo awal dan semua saldo baris cocok tetapi saldo akhir tidak tersedia', () => {
    const warnings = validate(
      statement({
        openingBalance: { minor: 100000, currency: 'IDR' },
        closingBalance: undefined,
        rows: [
          row({
            amount: { minor: -10000, currency: 'IDR' },
            balance: { minor: 90000, currency: 'IDR' },
          }),
          row({
            date: '2026-01-03',
            amount: { minor: -20000, currency: 'IDR' },
            balance: { minor: 70000, currency: 'IDR' },
          }),
        ],
      }),
    );

    expect(warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
  });

  it('memverifikasi saldo awal + mutasi + saldo akhir walau baris terakhir tanpa saldo', () => {
    const rows = [
      row({
        amount: { minor: -10000, currency: 'IDR' },
        balance: { minor: 90000, currency: 'IDR' },
      }),
      row({
        date: '2026-01-03',
        amount: { minor: -20000, currency: 'IDR' },
        balance: undefined,
      }),
    ];

    const valid = validate(
      statement({
        openingBalance: { minor: 100000, currency: 'IDR' },
        closingBalance: { minor: 70000, currency: 'IDR' },
        rows,
      }),
    );
    expect(valid).toEqual([]);

    const invalid = validate(
      statement({
        openingBalance: { minor: 100000, currency: 'IDR' },
        closingBalance: { minor: 80000, currency: 'IDR' },
        rows,
      }),
    );
    expect(invalid.map((warning) => warning.code)).toEqual(['balance-mismatch']);
    expect(invalid[0]?.message).toContain('Rp700,00');
    expect(invalid[0]?.message).toContain('Rp800,00');
  });

  it('memverifikasi saldo awal + mutasi + saldo akhir saat saldo per baris tidak tersedia', () => {
    const warnings = validate(
      statement({
        openingBalance: { minor: 100000, currency: 'IDR' },
        closingBalance: { minor: 70000, currency: 'IDR' },
        rows: [
          row({ amount: { minor: -10000, currency: 'IDR' }, balance: undefined }),
          row({
            date: '2026-01-03',
            amount: { minor: -20000, currency: 'IDR' },
            balance: undefined,
          }),
        ],
      }),
    );

    expect(warnings).toEqual([]);
  });

  it('melaporkan overflow tanpa RangeError saat perhitungan saldo melewati batas bilangan aman', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const largeCredits = [
      row({
        date: '2026-01-02',
        kind: 'credit',
        amount: { minor: max, currency: 'IDR' },
        balance: undefined,
      }),
      row({
        date: '2026-01-03',
        kind: 'credit',
        amount: { minor: max, currency: 'IDR' },
        balance: undefined,
      }),
    ];

    let closingWarnings: ReturnType<typeof validate> = [];
    expect(() => {
      closingWarnings = validate(
        statement({
          openingBalance: { minor: 0, currency: 'IDR' },
          closingBalance: { minor: 0, currency: 'IDR' },
          rows: largeCredits,
        }),
      );
    }).not.toThrow();
    const closingMismatch = closingWarnings.find((warning) => warning.code === 'balance-mismatch');
    expect(closingMismatch?.message).toContain('Rp180.143.985.094.819,82');
    expect(closingMismatch?.message).toContain('Rp0,00');
    expect(closingMismatch?.message).toContain('-Rp180.143.985.094.819,82');
    expect(closingMismatch?.expected).toBeUndefined();
    expect(closingMismatch?.actual).toEqual({ minor: 0, currency: 'IDR' });
    expect(closingMismatch?.difference).toBeUndefined();
    expect(closingWarnings.some((warning) => warning.code === 'amount-overflow')).toBe(true);

    let totalWarnings: ReturnType<typeof validate> = [];
    expect(() => {
      totalWarnings = validate(
        statement({
          openingBalance: undefined,
          closingBalance: undefined,
          rows: largeCredits,
          totals: { credit: { minor: max, currency: 'IDR' } },
        }),
      );
    }).not.toThrow();
    const totalMismatch = totalWarnings.find(
      (warning) => warning.code === 'total-mismatch' && warning.message.includes('credit'),
    );
    expect(totalMismatch?.message).toContain('Rp180.143.985.094.819,82');
    expect(totalMismatch?.message).toContain('Rp90.071.992.547.409,91');
    expect(totalMismatch?.expected).toBeUndefined();
    expect(totalMismatch?.actual).toEqual({ minor: max, currency: 'IDR' });
    expect(totalMismatch?.difference).toEqual({ minor: -max, currency: 'IDR' });
    expect(totalWarnings.some((warning) => warning.code === 'amount-overflow')).toBe(true);
    expect(totalWarnings.map((warning) => warning.code)).toContain('balance-unverified');

    let chainWarnings: ReturnType<typeof validate> = [];
    expect(() => {
      chainWarnings = validate(
        statement({
          openingBalance: { minor: 0, currency: 'IDR' },
          closingBalance: undefined,
          rows: [
            row({
              kind: 'credit',
              amount: { minor: max, currency: 'IDR' },
              balance: undefined,
            }),
            row({
              date: '2026-01-03',
              kind: 'credit',
              amount: { minor: max, currency: 'IDR' },
              balance: { minor: 0, currency: 'IDR' },
            }),
          ],
        }),
      );
    }).not.toThrow();
    const chainMismatch = chainWarnings.find((warning) => warning.code === 'balance-mismatch');
    expect(chainMismatch?.message).toContain('Rp180.143.985.094.819,82');
    expect(chainMismatch?.expected).toBeUndefined();
    expect(chainWarnings.some((warning) => warning.code === 'amount-overflow')).toBe(true);

    let differenceWarnings: ReturnType<typeof validate> = [];
    expect(() => {
      differenceWarnings = validate(
        statement({
          openingBalance: { minor: 0, currency: 'IDR' },
          closingBalance: undefined,
          rows: [
            row({
              kind: 'debit',
              amount: { minor: -max, currency: 'IDR' },
              balance: { minor: max, currency: 'IDR' },
            }),
          ],
        }),
      );
    }).not.toThrow();
    const differenceMismatch = differenceWarnings.find(
      (warning) => warning.code === 'balance-mismatch',
    );
    expect(differenceMismatch?.expected).toEqual({ minor: -max, currency: 'IDR' });
    expect(differenceMismatch?.actual).toEqual({ minor: max, currency: 'IDR' });
    expect(differenceMismatch?.difference).toBeUndefined();
    expect(differenceMismatch?.message).toContain('-Rp90.071.992.547.409,91');
    expect(differenceMismatch?.message).toContain('Rp90.071.992.547.409,91');
    expect(differenceWarnings.some((warning) => warning.code === 'amount-overflow')).toBe(true);
  });

  it('tetap mendeteksi saldo berjalan yang tidak cocok walau total saldo awal dan akhir cocok', () => {
    const warnings = validate(
      statement({
        openingBalance: { minor: 100000, currency: 'IDR' },
        closingBalance: { minor: 110000, currency: 'IDR' },
        rows: [
          row({
            amount: { minor: -10000, currency: 'IDR' },
            balance: { minor: 80000, currency: 'IDR' },
          }),
          row({
            date: '2026-01-03',
            kind: 'credit',
            amount: { minor: 20000, currency: 'IDR' },
            balance: { minor: 100000, currency: 'IDR' },
          }),
        ],
      }),
    );

    expect(warnings.map((warning) => warning.code)).toEqual(['balance-mismatch']);
    expect(warnings[0]?.page).toBe(1);
  });

  it('tidak menganggap rantai tanpa saldo awal dan saldo akhir sebagai terverifikasi, tetapi tetap mendeteksi selisih berjalan', () => {
    const consistent = validate(
      statement({
        openingBalance: undefined,
        closingBalance: undefined,
        rows: [
          row({ balance: { minor: 75000000, currency: 'IDR' } }),
          row({
            kind: 'credit',
            amount: { minor: 50000000, currency: 'IDR' },
            balance: { minor: 125000000, currency: 'IDR' },
          }),
        ],
      }),
    );
    expect(consistent.map((warning) => warning.code)).toEqual(['balance-unverified']);

    const inconsistent = validate(
      statement({
        openingBalance: undefined,
        closingBalance: undefined,
        rows: [
          row({ balance: { minor: 75000000, currency: 'IDR' } }),
          row({
            kind: 'credit',
            amount: { minor: 50000000, currency: 'IDR' },
            balance: { minor: 126000000, currency: 'IDR' },
          }),
        ],
      }),
    );
    expect(inconsistent.some((warning) => warning.code === 'balance-mismatch')).toBe(true);
  });
});
