import { createHash } from 'node:crypto';

/**
 * Pembuat PDF teks sintetis minimal untuk pengujian. Tidak memakai data nyata.
 * Semua konten dibuat di sini dan tidak boleh disimpan ke dalam repositori.
 */

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const CHAR_WIDTH_PER_POINT = 0.5;

const PADDING = Buffer.from(
  '28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a',
  'hex',
);

function md5(...parts) {
  const hash = createHash('md5');
  for (const part of parts) hash.update(part);
  return hash.digest();
}

function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, index) => index);
  let j = 0;
  for (let i = 0; i < 256; i += 1) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k += 1) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

function padPassword(password) {
  const bytes = Buffer.from(password, 'latin1').subarray(0, 32);
  const out = Buffer.alloc(32);
  bytes.copy(out, 0);
  PADDING.copy(out, bytes.length, 0, 32 - bytes.length);
  return out;
}

function escapePdfText(text) {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function num(value) {
  return Number(value.toFixed(2));
}

function streamObject(data) {
  return Buffer.concat([
    Buffer.from(`<< /Length ${data.length} >>\nstream\n`, 'latin1'),
    data,
    Buffer.from('\nendstream', 'latin1'),
  ]);
}

/**
 * @param {{ runs: { text: string, x: number, y: number, size?: number }[], width?: number, height?: number }[]} pages
 * @param {{ encrypt?: { userPassword: string, ownerPassword?: string } }} [options]
 * @returns {Uint8Array}
 */
export function buildPdf(pages, options = {}) {
  const width = pages[0]?.width ?? PAGE_WIDTH;
  const height = pages[0]?.height ?? PAGE_HEIGHT;
  const encryption = options.encrypt
    ? (() => {
        const userPad = padPassword(options.encrypt.userPassword);
        const ownerPad = padPassword(options.encrypt.ownerPassword ?? options.encrypt.userPassword);
        const ownerKey = md5(ownerPad).subarray(0, 5);
        const O = rc4(ownerKey, userPad);
        const P = -4;
        const pBuffer = Buffer.alloc(4);
        pBuffer.writeInt32LE(P, 0);
        const id = md5(Buffer.from('rekon-fixture-synthetic'));
        const fileKey = md5(userPad, O, pBuffer, id).subarray(0, 5);
        const U = rc4(fileKey, PADDING);
        return { O, U, fileKey, P, id };
      })()
    : null;

  const objectKey = (objectNumber) => {
    if (!encryption) return null;
    const extra = Buffer.from([
      objectNumber & 0xff,
      (objectNumber >> 8) & 0xff,
      (objectNumber >> 16) & 0xff,
      0,
      0,
    ]);
    return md5(encryption.fileKey, extra).subarray(0, 10);
  };

  const pageCount = pages.length;
  const firstPageObject = 4;
  const kids = pages.map((_, index) => `${firstPageObject + index * 2} 0 R`).join(' ');

  /** @type {(Buffer | string)[]} */
  const bodies = [];
  bodies.push('<< /Type /Catalog /Pages 2 0 R >>');
  bodies.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
  bodies.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

  pages.forEach((page, index) => {
    const contentObject = firstPageObject + index * 2 + 1;
    const content = page.runs
      .map(
        (run) =>
          `BT /F1 ${run.size ?? 9} Tf 1 0 0 1 ${num(run.x)} ${num(height - run.y)} Tm (${escapePdfText(run.text)}) Tj ET`,
      )
      .join('\n');
    const raw = Buffer.from(content, 'latin1');
    const data = encryption ? rc4(objectKey(contentObject), raw) : raw;
    bodies.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObject} 0 R >>`,
    );
    bodies.push(streamObject(data));
  });

  let encryptReference = '';
  if (encryption) {
    const encryptObject = bodies.length + 1;
    bodies.push(
      `<< /Filter /Standard /V 1 /R 2 /Length 40 /O <${encryption.O.toString('hex')}> /U <${encryption.U.toString('hex')}> /P ${encryption.P} >>`,
    );
    encryptReference = `/Encrypt ${encryptObject} 0 R`;
  }

  const idHex = encryption
    ? encryption.id.toString('hex')
    : md5(Buffer.from('rekon-fixture-plain')).toString('hex');
  const chunks = [];
  let offset = 0;
  const push = (part) => {
    const buffer = Buffer.isBuffer(part) ? part : Buffer.from(part, 'latin1');
    chunks.push(buffer);
    offset += buffer.length;
  };

  push('%PDF-1.4\n');
  push(Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const offsets = [];
  bodies.forEach((body, index) => {
    offsets.push(offset);
    push(`${index + 1} 0 obj\n`);
    push(body);
    push('\nendobj\n');
  });
  const xrefStart = offset;
  push(`xref\n0 ${bodies.length + 1}\n`);
  push('0000000000 65535 f \n');
  for (const value of offsets) push(`${String(value).padStart(10, '0')} 00000 n \n`);
  push(
    `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R ${encryptReference} /ID [<${idHex}><${idHex}>] >>\n`,
  );
  push(`startxref\n${xrefStart}\n%%EOF\n`);

  return new Uint8Array(Buffer.concat(chunks));
}

const COLUMNS = {
  date: 40,
  description: 95,
  debit: 300,
  credit: 400,
  balance: 500,
  debitRight: 385,
  creditRight: 485,
  balanceRight: 585,
};

function textRun(text, x, y, size = 9) {
  return { text, x, y, size };
}

function rightRun(text, rightEdge, y, size = 9) {
  return { text, x: rightEdge - text.length * size * CHAR_WIDTH_PER_POINT, y, size };
}

function headerRuns(pageNumber, totalPages, currency) {
  return [
    textRun('PT BANK CENTRAL ASIA Tbk', 40, 40),
    textRun(`Halaman ${pageNumber} dari ${totalPages}`, 480, 40),
    textRun('LAPORAN REKENING TAHAPAN', 40, 54),
    textRun('No. Rekening : 0000000000', 40, 72),
    textRun('Nama : NASABAH CONTOH', 40, 84),
    textRun('Periode : 01/01/2026 - 31/01/2026', 40, 96),
    textRun(`Mata Uang : ${currency}`, 40, 108),
    textRun('Tanggal', COLUMNS.date, 132),
    textRun('Keterangan', COLUMNS.description, 132),
    textRun('Mutasi', 340, 132),
    textRun('Saldo', COLUMNS.balance, 132),
    textRun('Debit', COLUMNS.debit, 144),
    textRun('Kredit', COLUMNS.credit, 144),
  ];
}

function rowRuns(y, date, description, amounts = {}) {
  const runs = [textRun(date, COLUMNS.date, y), textRun(description, COLUMNS.description, y)];
  if (amounts.debit) runs.push(rightRun(amounts.debit, COLUMNS.debitRight, y));
  if (amounts.credit) runs.push(rightRun(amounts.credit, COLUMNS.creditRight, y));
  if (amounts.balance) runs.push(rightRun(amounts.balance, COLUMNS.balanceRight, y));
  return runs;
}

function continuationRuns(y, description, amounts = {}) {
  const runs = [];
  if (description) runs.push(textRun(description, COLUMNS.description, y));
  if (amounts.debit) runs.push(rightRun(amounts.debit, COLUMNS.debitRight, y));
  if (amounts.credit) runs.push(rightRun(amounts.credit, COLUMNS.creditRight, y));
  if (amounts.balance) runs.push(rightRun(amounts.balance, COLUMNS.balanceRight, y));
  return runs;
}

/**
 * Laporan BCA sintetis dua halaman dengan satu transaksi yang keterangannya
 * berlanjut lintas halaman. Tidak memakai data nyata.
 * @param {{ currency?: string, closingBalance?: string, omitBalances?: boolean, encrypt?: { userPassword: string, ownerPassword?: string } }} [options]
 * @returns {Uint8Array}
 */
export function buildBcaStatementPdf(options = {}) {
  const currency = options.currency ?? 'IDR';
  const closingBalance = options.closingBalance ?? '1,324,500.00';
  const footer = (pageNumber) => [
    textRun('Dicetak tanggal 31/01/2026', 40, 812),
    textRun(`Halaman ${pageNumber} dari 2`, 480, 812),
  ];
  const encryptOption = options.encrypt ? { encrypt: options.encrypt } : {};

  if (options.omitBalances) {
    const tanpaSaldoPage1 = {
      runs: [
        ...headerRuns(1, 2, currency),
        ...rowRuns(170, '02/01/2026', 'TRSF E-BANKING DB 0201/WS0001', { debit: '250,000.00' }),
        ...rowRuns(186, '04/01/2026', 'GAJI BULANAN', { credit: '500,000.00' }),
        ...footer(1),
      ],
    };
    const tanpaSaldoPage2 = {
      runs: [
        ...headerRuns(2, 2, currency),
        ...rowRuns(170, '06/01/2026', 'SETORAN TUNAI', { credit: '250,000.00' }),
        ...footer(2),
      ],
    };
    return buildPdf([tanpaSaldoPage1, tanpaSaldoPage2], encryptOption);
  }

  const page1 = {
    runs: [
      ...headerRuns(1, 2, currency),
      ...rowRuns(170, '01/01/2026', 'SALDO AWAL', { balance: '1,000,000.00' }),
      ...rowRuns(186, '02/01/2026', 'TRSF E-BANKING DB 0201/WS0001', {
        debit: '250,000.00',
        balance: '750,000.00',
      }),
      ...rowRuns(200, '03/01/2026', 'TRSF E-BANKING DB 0301/WS0002', {
        debit: '100,000.00',
        balance: '650,000.00',
      }),
      ...rowRuns(214, '04/01/2026', 'GAJI BULANAN', {
        credit: '500,000.00',
        balance: '1,150,000.00',
      }),
      ...rowRuns(228, '05/01/2026', 'TRSF E-BANKING DB 0501/WS0003'),
      ...footer(1),
    ],
  };
  const page2 = {
    runs: [
      ...headerRuns(2, 2, currency),
      ...continuationRuns(170, 'KETERANGAN LANJUTAN LINTAS HALAMAN', {
        debit: '75,500.00',
        balance: '1,074,500.00',
      }),
      ...rowRuns(186, '06/01/2026', 'SETORAN TUNAI', {
        credit: '250,000.00',
        balance: '1,324,500.00',
      }),
      ...rowRuns(200, '31/01/2026', 'SALDO AKHIR', { balance: closingBalance }),
      ...footer(2),
    ],
  };

  return buildPdf([page1, page2], encryptOption);
}

const TAHAPAN = {
  date: 40,
  description: 95,
  cbg: 315,
  cbgRight: 350,
  mutasi: 380,
  mutasiRight: 480,
  mutasiSeparateRight: 465,
  saldo: 495,
  saldoRight: 585,
};

const TAHAPAN_NOTE =
  'Catatan: Laporan ini adalah bukti mutasi rekening tagihan BCA. Hubungi 1500888 untuk informasi.';

/**
 * Laporan REKENING TAHAPAN sintetis dua halaman: tanggal DD/MM dengan tahun
 * dari PERIODE, kolom CBG dan MUTASI tunggal (DB = debit, tanpa DB = kredit),
 * catatan BCA berulang, keterangan multibaris lintas halaman, dan footer ringkasan.
 * Tidak memakai data nyata.
 * @param {{ currency?: string, period?: string | null, periodPage2?: string | null, omitBalances?: boolean, ambiguousVariant?: boolean, continuationText?: string, footer?: { opening?: string, credit?: string, debit?: string, closing?: string, count?: number }, encrypt?: { userPassword: string, ownerPassword?: string } }} [options]
 * @returns {Uint8Array}
 */
export function buildTahapanStatementPdf(options = {}) {
  const currency = options.currency ?? 'IDR';
  const period = options.period === undefined ? 'NOVEMBER 2026' : options.period;
  const omitBalances = options.omitBalances === true;
  const footer = {
    opening: options.footer?.opening ?? '1,000,000.00',
    credit: options.footer?.credit ?? '600,000.00',
    debit: options.footer?.debit ?? '350,500.00',
    closing: options.footer?.closing ?? '1,249,500.00',
    count: options.footer?.count ?? 6,
  };

  const headerRuns = (pageNumber) => {
    const pagePeriod =
      pageNumber === 2 && options.periodPage2 !== undefined ? options.periodPage2 : period;
    return [
      textRun(TAHAPAN_NOTE, 40, 34),
      textRun(`Halaman ${pageNumber} dari 2`, 480, 52),
      ...(options.ambiguousVariant ? [textRun('LAPORAN REKENING KORAN', 40, 60)] : []),
      textRun('REKENING TAHAPAN', 40, 68),
      ...(pagePeriod !== null ? [textRun(`PERIODE : ${pagePeriod}`, 40, 82)] : []),
      textRun(`MATA UANG : ${currency}`, 40, 96),
      textRun('TANGGAL', TAHAPAN.date, 122),
      textRun('KETERANGAN', TAHAPAN.description, 122),
      textRun('CBG', TAHAPAN.cbg, 122),
      textRun('MUTASI', TAHAPAN.mutasi, 122),
      textRun('SALDO', TAHAPAN.saldo, 122),
    ];
  };

  const rowRuns = (y, date, description, entries = {}) => {
    const runs = [textRun(date, TAHAPAN.date, y), textRun(description, TAHAPAN.description, y)];
    if (entries.cbg) runs.push(rightRun(entries.cbg, TAHAPAN.cbgRight, y));
    if (entries.mutation && entries.marker) {
      runs.push(rightRun(entries.mutation, TAHAPAN.mutasiSeparateRight, y));
      runs.push(textRun(entries.marker, 470, y));
    } else if (entries.mutation) {
      runs.push(rightRun(entries.mutation, TAHAPAN.mutasiRight, y));
    }
    if (entries.balance && !omitBalances) {
      runs.push(rightRun(entries.balance, TAHAPAN.saldoRight, y));
    }
    return runs;
  };

  const pageBottom = [textRun('Dicetak tanggal 30/11/2026', 40, 815)];
  const page1Runs = [
    ...headerRuns(1),
    ...(omitBalances
      ? []
      : rowRuns(152, '01/11', 'SALDO AWAL', { cbg: '0000', balance: footer.opening })),
    ...rowRuns(168, '02/11', 'TRSF E-BANKING DB 0201/WS0001 REF 123456', {
      cbg: '1234',
      mutation: '250,000.00 DB',
      balance: '750,000.00',
    }),
    ...(options.continuationText
      ? [textRun(options.continuationText, TAHAPAN.description, 176)]
      : []),
    ...rowRuns(184, '03/11', 'BIAYA ADMINISTRASI', {
      cbg: '0000',
      mutation: '15,000.00',
      marker: 'DB',
      balance: '735,000.00',
    }),
    ...rowRuns(200, '04/11', 'SETORAN TUNAI 998877', {
      cbg: '0456',
      mutation: '500,000.00',
      balance: '1,235,000.00',
    }),
    ...rowRuns(216, '05/11', 'TRSF E-BANKING DB 0501/WS0002', {
      cbg: '1234',
      mutation: '75,500.00DB',
      balance: '1,159,500.00',
    }),
    ...pageBottom,
  ];

  const page2Runs = [
    ...headerRuns(2),
    textRun('TANGGAL :06/11', TAHAPAN.description, 152),
    textRun('KETERANGAN LANJUTAN LINTAS HALAMAN', TAHAPAN.description, 166),
    ...rowRuns(184, '06/11', 'SETORAN TUNAI', {
      cbg: '0000',
      mutation: '100,000.00',
      balance: '1,259,500.00',
    }),
    ...rowRuns(200, '07/11', 'BIAYA ADMINISTRASI', {
      cbg: '0000',
      mutation: '10,000.00 DB',
      balance: '1,249,500.00',
    }),
  ];

  const summaryEntries = [
    ...(omitBalances
      ? []
      : [
          ['SALDO AWAL', footer.opening],
          ['SALDO AKHIR', footer.closing],
        ]),
    ['MUTASI CR', footer.credit],
    ['MUTASI DB', footer.debit],
    ['JUMLAH TRANSAKSI', String(footer.count)],
  ];
  summaryEntries.forEach(([label, value], index) => {
    const y = 244 + index * 14;
    page2Runs.push(textRun(label, 330, y), rightRun(value, 585, y));
  });
  page2Runs.push(...pageBottom);

  return buildPdf(
    [{ runs: page1Runs }, { runs: page2Runs }],
    options.encrypt ? { encrypt: options.encrypt } : {},
  );
}

const SEABANK = {
  date: 40,
  description: 95,
  keluar: 318,
  keluarRight: 392,
  masuk: 420,
  masukRight: 494,
  saldo: 515,
  saldoRight: 588,
};

/**
 * Laporan REKENING TABUNGAN SeaBank sintetis dua halaman: kolom Keluar/Masuk
 * berdasarkan posisi, header tabel berulang, keterangan multibaris lintas
 * halaman, bunga dan pajak berurutan, saldo berjalan, serta footer ringkasan.
 * Tidak memakai data nyata.
 * @param {{ currency?: string, period?: string | null, closingBalance?: string, omitBalances?: boolean, swappedColumns?: boolean, footer?: { opening?: string, credit?: string, debit?: string, closing?: string, count?: number } }} [options]
 * @returns {Uint8Array}
 */
export function buildSeaBankStatementPdf(options = {}) {
  const currency = options.currency ?? 'IDR';
  const period = options.period === undefined ? '01/01/2026 - 31/01/2026' : options.period;
  const swapped = options.swappedColumns === true;
  const omitBalances = options.omitBalances === true;
  const footer = {
    opening: options.footer?.opening ?? '1,000,000.00',
    credit: options.footer?.credit ?? '515,500.00',
    debit: options.footer?.debit ?? '453,600.00',
    closing: options.footer?.closing ?? options.closingBalance ?? '1,061,900.00',
    count: options.footer?.count ?? 8,
  };
  const cols = swapped
    ? {
        ...SEABANK,
        keluar: SEABANK.masuk,
        keluarRight: SEABANK.masukRight,
        masuk: SEABANK.keluar,
        masukRight: SEABANK.keluarRight,
      }
    : SEABANK;

  const headerRuns = (pageNumber) => [
    textRun('PT BANK SEABANK INDONESIA Tbk', 40, 40),
    textRun(`Halaman ${pageNumber} dari 2`, 480, 40),
    textRun('SeaBank', 40, 54),
    textRun('LAPORAN REKENING TABUNGAN', 40, 68),
    textRun('No. Rekening : 0000000000', 40, 82),
    textRun('Nama : NASABAH CONTOH', 40, 94),
    ...(period !== null ? [textRun(`Periode : ${period}`, 40, 106)] : []),
    textRun(`Mata Uang : ${currency}`, 40, 118),
    textRun('Tanggal', cols.date, 140),
    textRun('Keterangan', cols.description, 140),
    textRun('Keluar', cols.keluar, 140),
    textRun('Masuk', cols.masuk, 140),
    textRun('Saldo', cols.saldo, 140),
  ];

  const rowRuns = (y, date, description, entries = {}) => {
    const runs = [textRun(date, cols.date, y), textRun(description, cols.description, y)];
    if (entries.keluar) runs.push(rightRun(entries.keluar, cols.keluarRight, y));
    if (entries.masuk) runs.push(rightRun(entries.masuk, cols.masukRight, y));
    if (entries.saldo && !omitBalances) runs.push(rightRun(entries.saldo, cols.saldoRight, y));
    return runs;
  };
  const continuationRuns = (y, description, entries = {}) =>
    rowRuns(y, '', description, entries).filter((run) => run.text !== '');

  const page1Runs = [
    ...headerRuns(1),
    ...(omitBalances ? [] : rowRuns(164, '01/01/2026', 'SALDO AWAL', { saldo: footer.opening })),
    ...rowRuns(182, '02/01/2026', 'TRANSFER KE REKENING TABUNGAN LAIN', {
      keluar: '250,000.00',
      saldo: '750,000.00',
    }),
    textRun('A/N NASABAH CONTOH', cols.description, 196),
    ...rowRuns(214, '03/01/2026', 'PEMBAYARAN TIKET PESAWAT', {
      keluar: '125,000.00',
      saldo: '625,000.00',
    }),
    ...rowRuns(230, '04/01/2026', 'BUNGA TABUNGAN', { masuk: '12,500.00', saldo: '637,500.00' }),
    ...rowRuns(246, '05/01/2026', 'PAJAK BUNGA', { keluar: '2,500.00', saldo: '635,000.00' }),
    ...rowRuns(262, '06/01/2026', 'TRANSFER DARI REKENING LAIN', {
      masuk: '500,000.00',
      saldo: '1,135,000.00',
    }),
    ...rowRuns(278, '07/01/2026', 'PEMBAYARAN BELANJA ONLINE'),
    textRun('Dicetak tanggal 31/01/2026', 40, 815),
  ];

  const page2Runs = [
    ...headerRuns(2),
    ...continuationRuns(162, 'TOKO SINTETIS CONTOH', {
      keluar: '75,500.00',
      saldo: '1,059,500.00',
    }),
    ...rowRuns(180, '08/01/2026', 'BUNGA TABUNGAN', { masuk: '3,000.00', saldo: '1,062,500.00' }),
    ...rowRuns(196, '09/01/2026', 'PAJAK BUNGA', { keluar: '600.00', saldo: '1,061,900.00' }),
  ];
  const summaryEntries = [
    ...(omitBalances
      ? []
      : [
          ['SALDO AWAL', footer.opening],
          ['SALDO AKHIR', footer.closing],
        ]),
    ['TOTAL MASUK', footer.credit],
    ['TOTAL KELUAR', footer.debit],
    ['JUMLAH TRANSAKSI', String(footer.count)],
  ];
  summaryEntries.forEach(([label, value], index) => {
    const y = 250 + index * 14;
    page2Runs.push(textRun(label, 330, y), rightRun(value, cols.saldoRight, y));
  });
  page2Runs.push(textRun('Dicetak tanggal 31/01/2026', 40, 815));

  return buildPdf([{ runs: page1Runs }, { runs: page2Runs }]);
}

/**
 * PDF sintetis yang isinya cocok dengan dua adapter sekaligus (BCA dan SeaBank)
 * untuk menguji penolakan varian ambigu tanpa menebak. Tidak memakai data nyata.
 * @returns {Uint8Array}
 */
export function buildAmbiguousBankPdf() {
  return buildPdf([
    {
      runs: [
        textRun('PT BANK CENTRAL ASIA Tbk', 40, 40),
        textRun('SeaBank', 480, 40),
        textRun('LAPORAN REKENING', 40, 54),
        textRun('Periode : 01/01/2026 - 31/01/2026', 40, 66),
        textRun('Mata Uang : IDR', 40, 78),
        textRun('Tanggal', 40, 122),
        textRun('Keterangan', 95, 122),
        textRun('CBG', 315, 122),
        textRun('Mutasi', 350, 122),
        textRun('Saldo', 500, 122),
        textRun('Tanggal', 40, 138),
        textRun('Keterangan', 95, 138),
        textRun('Keluar', 318, 138),
        textRun('Masuk', 420, 138),
        textRun('Saldo', 515, 138),
      ],
    },
  ]);
}

/** PDF berisi teks bank lain (bukan BCA) untuk menguji format tak dikenal. */
export function buildForeignBankPdf() {
  return buildPdf([
    {
      runs: [
        textRun('PT BANK LAIN Tbk', 40, 40),
        textRun('LAPORAN REKENING KORAN', 40, 54),
        textRun('Mata Uang : IDR', 40, 72),
        textRun('Tanggal', 40, 132),
        textRun('Keterangan', 95, 132),
        textRun('Saldo', 500, 132),
        textRun('Debit', 300, 144),
        textRun('Kredit', 400, 144),
        textRun('01/01/2026', 40, 170),
        textRun('SETORAN CONTOH', 95, 170),
        rightRun('250,000.00', 385, 170),
        rightRun('1,250,000.00', 585, 170),
      ],
    },
  ]);
}

/** PDF tanpa teks (meniru hasil pindai/gambar). */
export function buildImageOnlyPdf() {
  return buildPdf([{ runs: [] }]);
}

/**
 * Laporan BCA sintetis dengan dua kredit masing-masing di batas bilangan aman.
 * Jumlah keduanya melebihi Number.MAX_SAFE_INTEGER dan dipakai untuk menguji
 * penanganan overflow tanpa angka terbulatkan. Tidak memakai data nyata.
 */
export function buildOverflowStatementPdf() {
  const maxText = '90.071.992.547.409,91';
  return buildPdf([
    {
      runs: [
        ...headerRuns(1, 1, 'IDR'),
        ...rowRuns(170, '01/01/2026', 'SALDO AWAL', { balance: '0.00' }),
        ...rowRuns(186, '02/01/2026', 'KREDIT BESAR SINTETIS SATU', { credit: maxText }),
        ...rowRuns(200, '03/01/2026', 'KREDIT BESAR SINTETIS DUA', { credit: maxText }),
        ...rowRuns(214, '31/01/2026', 'SALDO AKHIR', { balance: '0.00' }),
      ],
    },
  ]);
}
