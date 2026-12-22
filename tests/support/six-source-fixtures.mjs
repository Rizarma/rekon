import { buildPdf } from './pdf-fixture.mjs';

/**
 * Pembuat PDF sintetis terkontrol untuk verifikasi alur gabungan enam sumber (#15).
 * Semua data dibuat di memori, tanpa identitas atau berkas nyata.
 */

const CHAR_WIDTH_PER_POINT = 0.5;

function textRun(text, x, y, size = 9) {
  return { text, x, y, size };
}

function rightRun(text, rightEdge, y, size = 9) {
  return { text, x: rightEdge - text.length * size * CHAR_WIDTH_PER_POINT, y, size };
}

function formatMinor(minor) {
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}.${fraction}`;
}

function positive(minor) {
  return formatMinor(Math.abs(minor));
}

function signed(minor) {
  return `${minor > 0 ? '+' : ''}${formatMinor(minor)}`;
}

function dateParts(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return { year, month, day };
}

const MONTHS_SHORT = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MEI',
  'JUN',
  'JUL',
  'AGU',
  'SEP',
  'OKT',
  'NOV',
  'DES',
];
const MONTHS_LONG = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function longDateId(iso) {
  const { year, month, day } = dateParts(iso);
  return `${day} ${MONTHS_LONG[month - 1]} ${year}`;
}

/**
 * BCA Rekening Tahapan sintetis satu halaman.
 * @param {{ periodLabel: string, openingMinor: number, rows: {date: string, description: string, minor: number}[], closingOverrideMinor?: number, fileName?: string }} options
 */
export function buildBcaFixture(options) {
  const rows = [...options.rows].sort((a, b) => a.date.localeCompare(b.date));
  const opening = options.openingMinor;
  let running = opening;
  let credit = 0;
  let debit = 0;
  const entryRuns = [];
  let y = 152;
  entryRuns.push(textRun('SALDO AWAL', 95, y, 9), rightRun(formatMinor(opening), 585, y, 9));
  y += 16;
  for (const row of rows) {
    running += row.minor;
    if (row.minor < 0) debit += -row.minor;
    else credit += row.minor;
    const { day, month } = dateParts(row.date);
    const dateText = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
    entryRuns.push(
      textRun(dateText, 40, y, 9),
      textRun(row.description, 95, y, 9),
      textRun('0000', 315, y, 9),
      rightRun(row.minor < 0 ? `${positive(row.minor)} DB` : positive(row.minor), 480, y, 9),
      rightRun(formatMinor(running), 585, y, 9),
    );
    y += 16;
  }
  const closing = options.closingOverrideMinor ?? running;
  y += 16;
  const summary = [
    ['SALDO AWAL', formatMinor(opening)],
    ['SALDO AKHIR', formatMinor(closing)],
    ['MUTASI CR', formatMinor(credit)],
    ['MUTASI DB', formatMinor(debit)],
    ['JUMLAH TRANSAKSI', String(rows.length)],
  ];
  for (const [label, value] of summary) {
    entryRuns.push(textRun(label, 330, y, 9), rightRun(value, 585, y, 9));
    y += 14;
  }
  if (y >= 820) throw new Error('Tata letak fixture BCA melebihi halaman.');

  const runs = [
    textRun('Catatan: Laporan ini adalah bukti mutasi rekening sintetis.', 40, 34),
    textRun('Halaman 1 dari 1', 480, 52),
    textRun('REKENING TAHAPAN', 40, 68),
    textRun(`PERIODE : ${options.periodLabel}`, 40, 82),
    textRun('MATA UANG : IDR', 40, 96),
    textRun('TANGGAL', 40, 122, 8),
    textRun('KETERANGAN', 95, 122, 8),
    textRun('CBG', 315, 122, 8),
    textRun('MUTASI', 380, 122, 8),
    textRun('SALDO', 495, 122, 8),
    ...entryRuns,
    textRun('Dicetak tanggal 31/12/2026', 40, 812, 8),
  ];
  return buildPdf([{ runs }]);
}

/**
 * SeaBank REKENING KORAN sintetis satu halaman.
 * @param {{ periodLabel: string, openingMinor: number, rows: {date: string, description: string, minor: number}[], closingOverrideMinor?: number }} options
 */
export function buildSeaBankFixture(options) {
  const rows = [...options.rows].sort((a, b) => a.date.localeCompare(b.date));
  const opening = options.openingMinor;
  const { year: periodYear, month: periodMonth } = dateParts(rows[0]?.date ?? '2026-12-01');
  const lastDay = new Date(Date.UTC(periodYear, periodMonth, 0)).getUTCDate();
  const periodRange = `01 ${MONTHS_LONG[periodMonth - 1]} ${periodYear} sampai ${String(lastDay).padStart(2, '0')} ${MONTHS_LONG[periodMonth - 1]} ${periodYear}`;

  let running = opening;
  let debit = 0;
  let credit = 0;
  for (const row of rows) {
    running += row.minor;
    if (row.minor < 0) debit += -row.minor;
    else credit += row.minor;
  }
  const closing = options.closingOverrideMinor ?? running;

  // Koordinat di bawah mengikuti gaya fixture format-realis (PDF bottom-up).
  // buildPdf memakai koordinat dari atas, jadi balikkan y sebelum dikirim.
  const runs = [
    textRun('REKENING KORAN', 460, 802),
    textRun('NO. REKENING SEABANK: 0000000000', 40, 705),
    textRun('RINGKASAN REKENING', 224, 591),
    textRun(periodRange, 221, 574),
    textRun('REKENING', 49, 544),
    textRun('SALDO AWAL', 174, 544),
    textRun('TRANSAKSI KELUAR', 250, 544),
    textRun('TRANSAKSI MASUK', 356, 544),
    textRun('SALDO AKHIR', 477, 544),
    textRun('TABUNGAN', 49, 513),
    rightRun(formatMinor(opening), 240, 513),
    rightRun(positive(debit), 343, 513),
    rightRun(positive(credit), 445, 513),
    rightRun(formatMinor(closing), 545, 513),
    textRun('TABUNGAN - RINCIAN TRANSAKSI', 189, 433),
    textRun('TANGGAL', 49, 402),
    textRun('TRANSAKSI', 148, 402),
    textRun('KELUAR', 296, 402),
    textRun('(IDR)', 327, 402),
    textRun('MASUK', 401, 402),
    textRun('(IDR)', 430, 402),
    textRun('SALDO AKHIR', 477, 402),
    textRun('(IDR)', 529, 402),
  ];

  let descY = 375;
  let balance = opening;
  for (const row of rows) {
    balance += row.minor;
    const { day, month } = dateParts(row.date);
    const dateText = `${String(day).padStart(2, '0')} ${MONTHS_SHORT[month - 1]}`;
    runs.push(textRun(row.description, 148, descY, 9));
    runs.push(textRun(dateText, 49, descY - 6, 9));
    if (row.minor < 0) runs.push(rightRun(positive(row.minor), 349.5, descY - 6, 9));
    else runs.push(rightRun(positive(row.minor), 452.5, descY - 6, 9));
    runs.push(rightRun(formatMinor(balance), 551.5, descY - 6, 9));
    descY -= 40;
    if (descY < 55) throw new Error('Tata letak fixture SeaBank melebihi halaman.');
  }
  runs.push(textRun('Dicetak tanggal 31/12/2026', 40, 40, 8));
  return buildPdf([{ runs: runs.map((run) => ({ ...run, y: 842 - run.y })) }]);
}

/**
 * Jenius rekening sintetis, format lama atau baru, satu halaman per blok akun.
 * @param {{
 *   format: 'lama' | 'baru',
 *   periodLabel?: string,
 *   blocks: { account: string, currency: string, openingMinor: number, rows: {date: string, description: string, minor: number}[], closingOverrideMinor?: number }[],
 * }} options
 */
export function buildJeniusFixture(options) {
  const isOld = options.format === 'lama';
  const periodLabel = options.periodLabel ?? '01/12/2026 - 31/12/2026';
  const pages = options.blocks.map((block, blockIndex) => {
    const runs = [
      textRun('JENIUS', 40, 36, 11),
      textRun('LAPORAN REKENING', 40, 52, 10),
      textRun(`Periode : ${periodLabel}`, 40, 68, 9),
      textRun('Nama : NASABAH CONTOH', 40, 82, 9),
      textRun(`Halaman ${blockIndex + 1} dari ${options.blocks.length}`, 470, 36, 9),
      textRun('Dicetak tanggal 31/12/2026', 40, 812, 8),
    ];
    let y = 110;
    const add = (run, step = 16) => {
      runs.push(run);
      y += step;
    };
    const addText = (text, x = 40, size = 9, step = 16) => add(textRun(text, x, y, size), step);
    if (isOld) {
      addText(block.account, 40, 10, 18);
      addText(`Mata Uang : ${block.currency}`, 40, 9, 18);
      runs.push(
        textRun('Tanggal', 40, y, 8),
        textRun('Keterangan', 95, y, 8),
        textRun('Debit', 292, y, 8),
        textRun('Kredit', 392, y, 8),
        textRun('Saldo', 492, y, 8),
      );
      y += 20;
    } else {
      addText(`${block.account} \u00b7 ${block.currency}`, 40, 10, 22);
      runs.push(
        textRun('Tanggal', 40, y, 8),
        textRun('Keterangan', 95, y, 8),
        textRun('Nominal', 392, y, 8),
        textRun('Saldo', 492, y, 8),
      );
      y += 20;
    }
    addText(`Saldo Awal : ${formatMinor(block.openingMinor)}`, 40, 9, 16);
    const rows = [...block.rows].sort((a, b) => a.date.localeCompare(b.date));
    let balance = block.openingMinor;
    for (const row of rows) {
      balance += row.minor;
      const { year, month, day } = dateParts(row.date);
      const dateText = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
      runs.push(textRun(dateText, 40, y, 9), textRun(row.description, 95, y, 9));
      if (isOld) {
        if (row.minor < 0) runs.push(rightRun(positive(row.minor), 372, y, 9));
        else runs.push(rightRun(positive(row.minor), 472, y, 9));
      } else {
        runs.push(rightRun(signed(row.minor), 472, y, 9));
      }
      runs.push(rightRun(formatMinor(balance), 585, y, 9));
      y += 16;
    }
    const closing = block.closingOverrideMinor ?? balance;
    addText(`Saldo Akhir : ${formatMinor(closing)}`, 40, 9, 16);
    if (y >= 790) throw new Error('Tata letak fixture Jenius melebihi halaman.');
    return { runs };
  });
  return buildPdf(pages);
}

/**
 * Jenius Kartu Kredit BILLING STATEMENT sintetis dua halaman.
 * @param {{
 *   titleMonth: string,
 *   statementDate: string,
 *   dueDate: string,
 *   openingMinor: number,
 *   closingMinor: number,
 *   rows: {date: string, postedDate?: string, description: string, minor: number}[],
 *   closingOverrideForSummary?: number,
 * }} options
 */
export function buildJeniusCardFixture(options) {
  const metadataRuns = [
    textRun(`BILLING STATEMENT ${options.titleMonth}`, 457, 50),
    textRun('Kartu Kredit Jenius 1 dari 2', 350, 62),
    textRun('INFORMASI TAGIHAN', 407, 84),
    textRun('Nomor Kartu Utama (d-Card)', 43, 108),
    textRun('0000 00** **** 8842', 43, 122),
    textRun(`Tanggal Cetak Tagihan : ${options.statementDate}`, 407, 122),
    textRun(`Tanggal Jatuh Tempo : ${options.dueDate}`, 407, 148),
    textRun('Ringkasan', 42, 176),
    textRun(`Tagihan Sebelumnya : ${formatMinor(options.openingMinor)}`, 42, 198),
    textRun(`Tagihan Saat Ini : ${formatMinor(options.closingMinor)}`, 42, 220),
    textRun(
      `Total Tagihan : Rp. ${formatMinor(options.closingOverrideForSummary ?? options.closingMinor)}`,
      42,
      242,
    ),
  ];
  const tableRuns = [
    textRun('BILLING STATEMENT', 457, 50),
    textRun('TANGGAL TRANSAKSI', 40, 100, 8),
    textRun('TANGGAL PEMBUKUAN', 145, 100, 8),
    textRun('DESKRIPSI', 250, 100, 8),
    textRun('JUMLAH', 523, 100, 8),
  ];
  let y = 140;
  const rows = [...options.rows].sort((a, b) => a.date.localeCompare(b.date));
  for (const row of rows) {
    tableRuns.push(
      textRun(longDateId(row.date), 40, y, 8),
      textRun(longDateId(row.postedDate ?? row.date), 145, y, 8),
      textRun(row.description, 250, y, 8),
      rightRun(`${positive(row.minor)}${row.minor > 0 ? ' CR' : ''}`, 550, y, 8),
    );
    y += 32;
    if (y > 780) throw new Error('Tata letak fixture kartu kredit melebihi halaman.');
  }
  return buildPdf([{ runs: metadataRuns }, { runs: tableRuns }]);
}

/**
 * GoPay LAPORAN MUTASI sintetis satu halaman.
 * @param {{
 *   account: string,
 *   periodLabel?: string,
 *   openingMinor: number,
 *   rows: {date: string, time: string, method: string, description: string, minor: number, id: string}[],
 *   closingOverrideMinor?: number,
 * }} options
 */
export function buildGoPayFixture(options) {
  const periodLabel = options.periodLabel ?? '01/12/2026 - 31/12/2026';
  const rows = [...options.rows].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.id.localeCompare(b.id),
  );
  const runs = [
    textRun('GOPAY', 40, 36, 11),
    textRun('LAPORAN MUTASI GOPAY', 40, 52, 10),
    textRun('Nama : NASABAH CONTOH', 40, 68, 9),
    textRun(`Periode : ${periodLabel}`, 40, 82, 9),
    textRun('Mata Uang : IDR', 40, 96, 9),
    textRun('Halaman 1 dari 1', 470, 36, 9),
    textRun('Dicetak tanggal 31/12/2026', 40, 812, 8),
  ];
  let y = 130;
  runs.push(textRun(`Dompet : ${options.account}`, 40, y, 10));
  y += 18;
  runs.push(
    textRun('Tanggal', 40, y, 8),
    textRun('Jam', 110, y, 8),
    textRun('Metode', 170, y, 8),
    textRun('Keterangan', 275, y, 8),
    textRun('Nominal', 440, y, 8),
  );
  y += 20;
  let credit = 0;
  let debit = 0;
  for (const row of rows) {
    const { year, month, day } = dateParts(row.date);
    const dateText = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
    if (row.minor > 0) credit += row.minor;
    else debit += -row.minor;
    runs.push(
      textRun(dateText, 40, y, 9),
      textRun(row.time, 110, y, 9),
      textRun(row.method, 170, y, 9),
      textRun(row.description, 275, y, 9),
      rightRun(signed(row.minor), 560, y, 9),
    );
    y += 16;
    runs.push(textRun(`ID Transaksi : ${row.id}`, 40, y, 8));
    y += 14;
  }
  const closing = options.closingOverrideMinor ?? options.openingMinor + credit - debit;
  const summary = [
    ['SALDO AWAL', formatMinor(options.openingMinor)],
    ['TOTAL MASUK', formatMinor(credit)],
    ['TOTAL KELUAR', formatMinor(debit)],
    ['SALDO AKHIR', formatMinor(closing)],
    ['JUMLAH TRANSAKSI', String(rows.length)],
  ];
  y += 10;
  for (const [label, value] of summary) {
    runs.push(textRun(`${label} : ${value}`, 40, y, 9));
    y += 14;
  }
  if (y >= 795) throw new Error('Tata letak fixture GoPay melebihi halaman.');
  return buildPdf([{ runs }]);
}

/**
 * Gojek riwayat pesanan sintetis satu halaman.
 * @param {{ orders: {date: string, time: string, service: string, method: string, description: string, totalMinor: number, externalId: string}[], periodLabel?: string }} options
 */
export function buildGojekFixture(options) {
  const periodLabel = options.periodLabel ?? '01/12/2026 - 31/12/2026';
  const runs = [
    textRun('GOJEK', 40, 36, 11),
    textRun('RIWAYAT PESANAN GOJEK', 40, 52, 10),
    textRun('Nama : NASABAH CONTOH', 40, 68, 9),
    textRun(`Periode : ${periodLabel}`, 40, 82, 9),
    textRun('Mata Uang : IDR', 40, 96, 9),
    textRun('Halaman 1 dari 1', 470, 36, 9),
    textRun('Dicetak tanggal 31/12/2026', 40, 812, 8),
  ];
  let y = 130;
  const addLine = (text, size = 9, step = 14) => {
    runs.push(textRun(text, 40, y, size));
    y += step;
  };
  const orders = [...options.orders].sort((a, b) => a.date.localeCompare(b.date));
  orders.forEach((order, index) => {
    const { year, month, day } = dateParts(order.date);
    const dateLabel = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
    addLine(`PESANAN ${index + 1}`, 10, 18);
    addLine(`No. Pesanan : ${order.externalId}`);
    addLine(`Waktu : ${dateLabel} ${order.time}`);
    addLine(`Layanan : ${order.service}`);
    addLine(`Metode Pembayaran : ${order.method}`);
    addLine(`Keterangan : ${order.description}`);
    addLine(`Total : ${formatMinor(order.totalMinor)}`);
    addLine('Alamat Jemput : Jl. Sintetis Contoh No. 10', 8, 13);
    y += 4;
  });
  const totalMinor = orders.reduce((sum, order) => sum + order.totalMinor, 0);
  addLine(`JUMLAH PESANAN : ${orders.length}`);
  addLine(`TOTAL PESANAN : ${formatMinor(totalMinor)}`);
  if (y >= 795) throw new Error('Tata letak fixture Gojek melebihi halaman.');
  return buildPdf([{ runs }]);
}
