import { describe, expect, it } from 'vitest';

import { isGoPayJagoStatement, parseGoPayJago } from '../src/adapters/gopay-jago';
import { isGojekHistoryStatement, parseGojekHistory } from '../src/adapters/gojek-history';
import {
  isJeniusCardBillingStatement,
  parseJeniusCardBilling,
} from '../src/adapters/jenius-cc-billing';
import { isJeniusEStatement, parseJeniusEStatement } from '../src/adapters/jenius-estatement';
import { isSeaBankKoranStatement, parseSeaBankKoran } from '../src/adapters/seabank-koran';
import { readBatch } from '../src/import';
import { validate } from '../src/validate';
import { buildPdf } from './support/pdf-fixture.mjs';
import { run, type LineSpec, type RunSpec } from './support/pages';

const CHAR_WIDTH = 4.5;

function L(y: number, ...items: RunSpec[]): LineSpec {
  return { y, runs: items };
}

function rightAt(text: string, rightEdge: number): RunSpec {
  const width = text.length * CHAR_WIDTH;
  return { text, x: rightEdge - width, width };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function pdfFile(pages: LineSpec[][], name: string, size = 9): File {
  const bytes = buildPdf(
    pages.map((lines) => ({
      runs: lines.flatMap((line) =>
        line.runs.map((item) => ({ text: item.text, x: item.x, y: 842 - line.y, size })),
      ),
    })),
  );
  return new File([toArrayBuffer(bytes)], name, { type: 'application/pdf' });
}

async function read(pages: LineSpec[][], name = 'laporan-sintetis.pdf', size = 9) {
  const [result] = await readBatch([pdfFile(pages, name, size)]);
  if (!result) throw new Error('Hasil impor tidak tersedia.');
  return result;
}

describe('Varian laporan ekspor nyata', () => {
  it('matcher dan parser varian baru menolak halaman kosong tanpa melempar galat', () => {
    const empty = [{ number: 1, width: 595, height: 842, lines: [] }];
    expect(isSeaBankKoranStatement(empty)).toBe(false);
    expect(isGoPayJagoStatement(empty)).toBe(false);
    expect(isGojekHistoryStatement(empty)).toBe(false);
    expect(isJeniusEStatement(empty)).toBe(false);
    expect(isJeniusCardBillingStatement(empty)).toBe(false);
    expect(parseSeaBankKoran(empty)).toEqual([]);
    expect(parseGoPayJago(empty)).toEqual([]);
    expect(parseGojekHistory(empty)).toEqual([]);
    expect(parseJeniusEStatement(empty)).toEqual([]);
    expect(parseJeniusCardBilling(empty)).toEqual([]);
  });

  it('menolak halaman mirip GoPay Jago tanpa penanda penyedia GoPay/Jago (ADR-0002)', () => {
    const barePage = [
      {
        number: 1,
        width: 595,
        height: 842,
        lines: [
          {
            y: 800,
            text: 'E-statement Periode transaksi : 1 Januari 2026 - 31 Januari 2026',
            runs: [
              {
                text: 'E-statement Periode transaksi : 1 Januari 2026 - 31 Januari 2026',
                x: 100,
                width: 300,
              },
            ],
          },
          {
            y: 700,
            text: 'Tanggal Transaksi ID transaksi Metode pembayaran Jumlah',
            runs: [
              { text: 'Tanggal', x: 21, width: 30 },
              { text: 'Transaksi', x: 95, width: 40 },
              { text: 'ID transaksi', x: 267, width: 50 },
              { text: 'Metode pembayaran', x: 381, width: 60 },
              { text: 'Jumlah', x: 507, width: 30 },
            ],
          },
        ],
      },
    ];
    expect(isGoPayJagoStatement(barePage)).toBe(false);
  });

  it('membaca SeaBank REKENING KORAN dengan kolom Keluar/Masuk/Saldo Akhir dan tanggal tanpa tahun', async () => {
    const page: LineSpec[] = [
      L(802, run('REKENING KORAN', 460)),
      L(705, run('NO. REKENING SEABANK: 0000000000', 40)),
      L(591, run('RINGKASAN REKENING', 224)),
      L(574, run('01 JAN 2026 sampai 31 JAN 2026', 221)),
      L(
        544,
        run('REKENING', 49),
        run('SALDO AWAL', 174),
        run('TRANSAKSI KELUAR', 250),
        run('TRANSAKSI MASUK', 356),
        run('SALDO AKHIR', 477),
      ),
      L(
        513,
        run('TABUNGAN', 49),
        rightAt('1.000.000', 240),
        rightAt('250.000', 343),
        rightAt('300.000', 445),
        rightAt('1.050.000', 545),
      ),
      L(433, run('TABUNGAN - RINCIAN TRANSAKSI', 189)),
      L(
        402,
        run('TANGGAL', 49),
        run('TRANSAKSI', 148),
        run('KELUAR', 296),
        run('(IDR)', 327),
        run('MASUK', 401),
        run('(IDR)', 430),
        run('SALDO AKHIR', 477),
        run('(IDR)', 529),
      ),
      L(375, run('Transfer ke rekening lain', 148)),
      L(369, run('02 JAN', 49), rightAt('250.000', 349.5), rightAt('750.000', 551.5)),
      L(362, run('Biaya transfer', 148)),
      L(335, run('Top Up eWallet', 148)),
      L(328, run('03 JAN', 49), rightAt('300.000', 452.5), rightAt('1.050.000', 551.5)),
      L(321, run('BCA', 148)),
    ];

    const result = await read([page]);
    const statement = result.statements[0];

    expect(result.status).toBe('ok');
    expect(statement).toMatchObject({
      provider: 'SeaBank',
      variant: 'rekening-koran',
      currency: 'IDR',
      account: 'Tabungan',
      period: { months: ['2026-01'], raw: '01 JAN 2026 sampai 31 JAN 2026' },
      openingBalance: { minor: 100_000_000, currency: 'IDR' },
      closingBalance: { minor: 105_000_000, currency: 'IDR' },
      totals: {
        debit: { minor: 25_000_000, currency: 'IDR' },
        credit: { minor: 30_000_000, currency: 'IDR' },
      },
    });
    expect(
      statement?.rows.map((row) => [row.date, row.kind, row.entryType, row.amount.minor]),
    ).toEqual([
      ['2026-01-02', 'debit', 'transfer', -25_000_000],
      ['2026-01-03', 'credit', 'topup', 30_000_000],
    ]);
    expect(statement?.rows[0]?.description).toBe('Transfer ke rekening lain Biaya transfer');
    expect(statement?.rows[0]?.balance).toEqual({ minor: 75_000_000, currency: 'IDR' });
    expect(statement ? validate(statement) : []).toEqual([]);
    expect(isSeaBankKoranStatement([{ number: 1, width: 595, height: 842, lines: [] }])).toBe(
      false,
    );
  });

  it('membaca GoPay Tabungan by Jago termasuk ID terpotong, jam, metode, dan nominal Coins tanpa Rp', async () => {
    const page: LineSpec[] = [
      L(
        807,
        run('E-statement', 100),
        run('Halaman 1 dari 1', 193),
        run('Periode transaksi : 1 Januari 2026 - 31 Januari 2026', 356),
      ),
      L(
        679,
        run('Tanggal', 21),
        run('Transaksi', 95),
        run('ID transaksi', 267),
        run('Metode pembayaran', 381),
        run('Jumlah', 507),
      ),
      L(
        648,
        run('02/01/2026', 21),
        run('Kopi Sintetis', 95),
        run('1234567890123456ABCD', 267),
        run('Tabungan by Jago', 396),
        rightAt('-Rp25.000', 574),
      ),
      L(637, run('09:15', 21), run('Bagian Dua', 95), run('WXYZID', 267)),
      L(
        603,
        run('05/01/2026', 21),
        run('GoPay Tabungan top up', 95),
        run('9988776655443322QQQQ', 267),
        run('Tabungan by Jago', 396),
        rightAt('Rp100.000', 574),
      ),
      L(592, run('08:30', 21), run('ZZZZID', 267)),
      L(
        558,
        run('06/01/2026', 21),
        run('GoPay Coins kedaluwarsa', 95),
        run('IDCOIN1', 267),
        run('GoPay Coins', 396),
        rightAt('-500', 574),
      ),
      L(547, run('10:00', 21), run('COINID', 267)),
    ];

    const result = await read([page]);
    const statement = result.statements[0];

    expect(result.warnings.map((warning) => warning.code)).toEqual(['balance-unverified']);
    expect(statement).toMatchObject({
      provider: 'GoPay',
      variant: 'tabungan-jago',
      currency: 'IDR',
      account: 'GoPay Tabungan by Jago',
      period: {
        months: ['2026-01'],
        raw: '1 Januari 2026 - 31 Januari 2026',
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      },
    });
    expect(statement?.rows).toHaveLength(3);
    expect(statement?.rows[0]).toMatchObject({
      date: '2026-01-02',
      time: '09:15',
      description: 'Kopi Sintetis Bagian Dua',
      paymentMethod: 'Tabungan by Jago',
      externalId: '1234567890123456ABCDWXYZID',
      kind: 'debit',
      amount: { minor: -2_500_000, currency: 'IDR' },
    });
    expect(statement?.rows[1]).toMatchObject({
      date: '2026-01-05',
      time: '08:30',
      externalId: '9988776655443322QQQQZZZZID',
      kind: 'credit',
      entryType: 'topup',
      amount: { minor: 10_000_000, currency: 'IDR' },
    });
    expect(statement?.rows[2]).toMatchObject({
      date: '2026-01-06',
      description: 'GoPay Coins kedaluwarsa',
      paymentMethod: 'GoPay Coins',
      kind: 'debit',
      entryType: 'other',
      amount: { minor: -50_000, currency: 'IDR' },
    });
    expect(statement ? validate(statement).map((warning) => warning.code) : []).toEqual([
      'balance-unverified',
    ]);
  });

  it('membaca riwayat pesanan Gojek berbahasa Inggris tanpa menyimpan alamat', async () => {
    const page: LineSpec[] = [
      L(804, run('Transaction period:', 503)),
      L(793, run('1 January 2026 - 30 November 2026', 434)),
      L(575, run('Transaction', 83), run('Payment', 447)),
      L(
        569,
        run('Date', 23),
        run('Service', 143),
        run('Origin', 203),
        run('Destination', 325),
        run('Total paid', 506),
      ),
      L(
        544,
        run('05/01/2026', 23),
        run('F-123456', 83),
        run('GoFood', 143),
        run('Warung Sintetis', 203),
        run('Kost Contoh', 325),
        run('GoPay', 447),
        rightAt('Rp25.000', 538),
      ),
      L(
        535,
        run('07:15:00 AM', 23),
        run('CEPAAAT', 143),
        run('Jl. Alamat Sintetis No. 10', 203),
        run('Tabungan', 447),
      ),
      L(
        475,
        run('04/01/2026', 23),
        run('RB-9988-', 83),
        run('GoRide', 143),
        run('Toko Sintetis', 203),
        run('Kantor Contoh', 325),
        run('GoPay', 447),
        rightAt('Rp15.000', 538),
      ),
      L(
        465,
        run('06:30:00 PM', 23),
        run('123456', 83),
        run('CEPAAAT', 143),
        run('Jl. Alamat Sintetis No. 20', 325),
        run('Tabungan', 447),
      ),
    ];

    const result = await read([page]);
    const statement = result.statements[0];

    expect(result.status).toBe('ok');
    expect(statement).toMatchObject({
      provider: 'Gojek',
      variant: 'riwayat-pesanan',
      kind: 'estimate',
      currency: 'IDR',
      period: {
        months: [
          '2026-01',
          '2026-02',
          '2026-03',
          '2026-04',
          '2026-05',
          '2026-06',
          '2026-07',
          '2026-08',
          '2026-09',
          '2026-10',
          '2026-11',
        ],
      },
    });
    expect(statement?.rows).toEqual([
      {
        date: '2026-01-05',
        time: '07:15:00 AM',
        description: 'CEPAAAT',
        kind: 'debit',
        entryType: 'payment',
        service: 'GoFood',
        paymentMethod: 'GoPay Tabungan',
        externalId: 'F-123456',
        amount: { minor: -2_500_000, currency: 'IDR' },
        pages: [1],
      },
      {
        date: '2026-01-04',
        time: '06:30:00 PM',
        description: 'CEPAAAT',
        kind: 'debit',
        entryType: 'payment',
        service: 'GoRide',
        paymentMethod: 'GoPay Tabungan',
        externalId: 'RB-9988-123456',
        amount: { minor: -1_500_000, currency: 'IDR' },
        pages: [1],
      },
    ]);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('Jl. ');
    expect(serialized).not.toContain('Warung Sintetis');
    expect(serialized).not.toContain('Kost Contoh');
    expect(serialized).not.toContain('Toko Sintetis');
    expect(statement ? validate(statement) : []).toEqual([]);
  });

  it('membaca Jenius E-STATEMENT per subrekening dan mata uang', async () => {
    const summaryPage: LineSpec[] = [
      L(806, run('E-STATEMENT January 2026', 488)),
      L(606, run('Wealth Summary', 27)),
      L(474, run('Cash Summary', 27)),
      L(46, run('www.jenius.com', 523)),
    ];
    const page2: LineSpec[] = [
      L(806, run('E-STATEMENT January 2026', 488)),
      L(583, run('Active Balance IDR', 27)),
      L(548, run('DATE & TIME', 27), run('DETAILS', 107), run('NOTES', 287), run('AMOUNT', 543)),
      L(518, run('PREVIOUS BALANCE', 107), rightAt('1,000,000', 570)),
      L(492, run('02 Jan 2026', 27), run('Transfer Masuk', 107), rightAt('+300,000', 570)),
      L(
        485,
        run('09:15', 27),
        run('12345678|9999|@D1I|0001 | Bunga', 107),
        run('Interest Note', 287),
      ),
      L(462, run('03 Jan 2026', 27), run('Biaya Admin', 107), rightAt('-50,000', 570)),
      L(
        455,
        run('10:00', 27),
        run('87654321|9999|@D2I|0002 | Biaya & pajak', 107),
        run('Fee Note', 287),
      ),
      L(335, run('ENDING BALANCE', 107), rightAt('1,250,000', 570)),
      L(293, run('Active Balance USD', 27)),
      L(258, run('DATE & TIME', 27), run('DETAILS', 107), run('NOTES', 287), run('AMOUNT', 543)),
      L(228, run('PREVIOUS BALANCE', 107), rightAt('10.00', 570)),
      L(202, run('04 Jan 2026', 27), run('Interest', 107), rightAt('+0.50', 570)),
      L(126, run('ENDING BALANCE', 107), rightAt('10.50', 570)),
    ];
    const page3: LineSpec[] = [
      L(602, run('FLEXI SAVER - Flexi Saver', 27)),
      L(
        569,
        run('DATE & TIME', 27),
        run('DETAILS', 107),
        run('AMOUNT', 447),
        run('ENDING BALANCE', 519),
      ),
      L(539, run('PREVIOUS BALANCE', 107), rightAt('500,000', 582)),
      L(
        514,
        run('04 Jan 2026', 27),
        run('Top Up', 107),
        rightAt('+100,000', 474),
        rightAt('600,000', 582),
      ),
      L(507, run('09:00', 27), run('Tabungan', 107)),
      L(425, run('ENDING BALANCE', 107), rightAt('600,000', 582)),
    ];

    const result = await read([summaryPage, page2, page3], 'jenius-english.pdf', 6);
    const statements = result.statements;

    expect(result.status).toBe('ok');
    expect(result.warnings).toEqual([]);
    expect(statements).toHaveLength(3);
    expect(
      statements.map((statement) => [
        statement.provider,
        statement.variant,
        statement.account,
        statement.currency,
      ]),
    ).toEqual([
      ['Jenius', 'e-statement', 'Active Balance IDR', 'IDR'],
      ['Jenius', 'e-statement', 'Active Balance USD', 'USD'],
      ['Jenius', 'e-statement', 'Flexi Saver', 'IDR'],
    ]);
    expect(statements[0]).toMatchObject({
      period: { months: ['2026-01'] },
      openingBalance: { minor: 100_000_000, currency: 'IDR' },
      closingBalance: { minor: 125_000_000, currency: 'IDR' },
    });
    expect(
      statements[0]?.rows.map((row) => [
        row.date,
        row.time,
        row.kind,
        row.entryType,
        row.amount.minor,
        row.description,
      ]),
    ).toEqual([
      [
        '2026-01-02',
        '09:15',
        'credit',
        'interest',
        30_000_000,
        'Transfer Masuk Bunga Interest Note',
      ],
      ['2026-01-03', '10:00', 'debit', 'tax', -5_000_000, 'Biaya Admin Biaya & pajak Fee Note'],
    ]);
    expect(statements[1]).toMatchObject({
      openingBalance: { minor: 1_000, currency: 'USD' },
      closingBalance: { minor: 1_050, currency: 'USD' },
    });
    expect(statements[1]?.rows[0]).toMatchObject({
      entryType: 'interest',
      amount: { minor: 50, currency: 'USD' },
    });
    expect(statements[2]?.rows[0]).toMatchObject({
      date: '2026-01-04',
      time: '09:00',
      entryType: 'topup',
      amount: { minor: 10_000_000, currency: 'IDR' },
      balance: { minor: 60_000_000, currency: 'IDR' },
    });
    for (const statement of statements) expect(validate(statement)).toEqual([]);
  });

  it('membaca Jenius BILLING STATEMENT dengan pelunasan CR, kurs asal, dan Total Tagihan sebagai saldo akhir', async () => {
    const page1: LineSpec[] = [
      L(800, run('BILLING STATEMENT JANUARI 2026', 457)),
      L(794, run('Kartu Kredit Jenius 1 dari 2', 350)),
      L(747, run('INFORMASI TAGIHAN', 407)),
      L(
        716,
        run('Nomor Kartu Utama (d-Card)', 43),
        run('Total Tagihan', 300),
        run('Tanggal Cetak Tagihan', 407),
      ),
      L(
        710,
        run('0000 00** **** 8842', 43),
        run('Rp. 1,510,000.00', 300),
        run('05 Januari 2026', 407),
      ),
      L(
        681,
        run('Kolektibilitas', 43),
        run('Pembayaran Minimum', 200),
        run('Tanggal Jatuh Tempo', 407),
      ),
      L(675, run('Lancar', 43), run('Rp. 500,000.00', 200), run('05 Februari 2026', 407)),
      L(633, run('Ringkasan', 42)),
      L(577, run('Tagihan Sebelumnya', 42), rightAt('2,000,000.00', 300)),
      L(551, run('Tagihan Saat Ini', 42), rightAt('1,510,000.70', 300)),
      L(525, run('Pembayaran Sebelumnya', 42), run('+', 200), run('1,000,000.00 CR', 220)),
      L(498, run('Total Tagihan', 42), rightAt('Rp. 1,510,000.00', 300)),
    ];
    const page2: LineSpec[] = [
      L(800, run('BILLING STATEMENT JANUARI 2026', 457)),
      L(
        753,
        run('TANGGAL TRANSAKSI', 40),
        run('TANGGAL PEMBUKUAN', 145),
        run('DESKRIPSI', 250),
        run('JUMLAH', 523),
      ),
      L(724, run('Tagihan Sebelumnya', 250), rightAt('2,000,000.00', 550)),
      L(
        693,
        run('27 Des 2025', 40),
        run('27 Des 2025', 145),
        run('Pembayaran Kartu Kredit', 250),
        rightAt('1,000,000.00 CR', 550),
      ),
      L(
        630,
        run('28 Des 2025', 40),
        run('29 Des 2025', 145),
        run('BELANJA SINTETIS', 250),
        rightAt('200,000.00', 550),
      ),
      L(
        598,
        run('29 Des 2025', 40),
        run('29 Des 2025', 145),
        run('BUNGA SINTETIS', 250),
        rightAt('50,000.00', 550),
      ),
      L(
        567,
        run('30 Des 2025', 40),
        run('30 Des 2025', 145),
        run('BIAYA ADMINISTRASI', 250),
        rightAt('100,000.00', 550),
      ),
      L(
        504,
        run('31 Des 2025', 40),
        run('31 Des 2025', 145),
        run('LAYANAN ASING', 250),
        rightAt('160,000.00', 550),
      ),
      L(500, run('(USD 10.00 = IDR 16,000.00)', 250)),
    ];

    const result = await read([page1, page2], 'jenius-billing.pdf', 6);
    const statement = result.statements[0];

    expect(result.status).toBe('ok');
    expect(result.warnings).toEqual([]);
    expect(statement).toMatchObject({
      provider: 'Jenius',
      variant: 'tagihan-bulanan',
      currency: 'IDR',
      account: 'Kartu Kredit',
      cardLast4: '8842',
      billing: {
        statementDate: '2026-01-05',
        dueDate: '2026-02-05',
        billingCycleDay: 5,
      },
      openingBalance: { minor: 200_000_000, currency: 'IDR' },
      closingBalance: { minor: 151_000_000, currency: 'IDR' },
    });
    expect(
      statement?.rows.map((row) => [
        row.date,
        row.postedDate,
        row.kind,
        row.entryType,
        row.amount.minor,
        row.description,
      ]),
    ).toEqual([
      ['2025-12-27', '2025-12-27', 'credit', 'repayment', 100_000_000, 'Pembayaran Kartu Kredit'],
      ['2025-12-28', '2025-12-29', 'debit', 'purchase', -20_000_000, 'BELANJA SINTETIS'],
      ['2025-12-29', '2025-12-29', 'debit', 'interest', -5_000_000, 'BUNGA SINTETIS'],
      ['2025-12-30', '2025-12-30', 'debit', 'fee', -10_000_000, 'BIAYA ADMINISTRASI'],
      ['2025-12-31', '2025-12-31', 'debit', 'purchase', -16_000_000, 'LAYANAN ASING'],
    ]);
    expect(statement?.rows[4]?.originalAmount).toEqual({ minor: 1_000, currency: 'USD' });
    expect(statement?.rows[4]?.exchangeRate).toEqual({ minor: 1_600_000, currency: 'IDR' });
    expect(statement ? validate(statement) : []).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('0000 00**');
    expect(JSON.stringify(result)).not.toContain('0000000000008842');
  });
});
