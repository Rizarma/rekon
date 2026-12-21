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

const JENIUS_OLD = {
  date: 40,
  description: 95,
  debit: 292,
  credit: 392,
  saldo: 492,
  debitRight: 372,
  creditRight: 472,
  saldoRight: 585,
};

const JENIUS_NEW = {
  date: 40,
  description: 95,
  nominal: 392,
  saldo: 492,
  nominalRight: 472,
  saldoRight: 585,
};

/**
 * Laporan rekening Jenius sintetis empat blok (Rekening Utama IDR, Saver IDR,
 * e-Card IDR, Rekening Utama USD) dalam dua susunan setara:
 * - `lama`: header akun dan `Mata Uang : XXX` terpisah, kolom Debit/Kredit, ringkasan portofolio di awal.
 * - `baru`: header gabungan `Akun · XXX`, kolom Nominal bertanda (+/-), ringkasan portofolio di akhir.
 * Keduanya memuat header berulang lintas halaman, baris lanjutan lintas halaman,
 * ringkasan portofolio dan saldo kartu tertaut yang harus diabaikan. Tidak memakai data nyata.
 * @param {{
 *   format?: 'lama' | 'baru',
 *   mismatch?: { account: string, currency: string, closing: string } | null,
 *   ambiguous?: boolean,
 *   includeSgd?: boolean,
 * }} [options]
 * @returns {Uint8Array}
 */
export function buildJeniusStatementPdf(options = {}) {
  const isOld = options.format === 'lama';
  const includeSgd = options.includeSgd === true;
  const mismatch = options.mismatch ?? null;
  const pages = [];
  let current = null;
  let y = 110;

  const add = (run, step = 16) => {
    current.runs.push(run);
    y += step;
  };
  const addText = (text, x = 40, size = 9, step = 16) => add(textRun(text, x, y, size), step);

  const startPage = () => {
    current = { runs: [] };
    pages.push(current);
    current.runs.push(
      textRun('JENIUS', 40, 36, 11),
      textRun('LAPORAN REKENING', 40, 52, 10),
      textRun('Periode : 01/11/2026 - 30/11/2026', 40, 68, 9),
      textRun('Nama : NASABAH CONTOH', 40, 82, 9),
    );
    y = 110;
  };

  const finishPage = (pageNumber) => {
    current.runs.push(textRun(`Halaman ${pageNumber} dari 4`, 470, 36, 9));
    current.runs.push(textRun('Dicetak tanggal 30/11/2026', 40, 812, 8));
  };

  const addColumnHeader = () => {
    if (isOld) {
      current.runs.push(
        textRun('Tanggal', JENIUS_OLD.date, y, 8),
        textRun('Keterangan', JENIUS_OLD.description, y, 8),
        textRun('Debit', JENIUS_OLD.debit, y, 8),
        textRun('Kredit', JENIUS_OLD.credit, y, 8),
        textRun('Saldo', JENIUS_OLD.saldo, y, 8),
      );
    } else {
      current.runs.push(
        textRun('Tanggal', JENIUS_NEW.date, y, 8),
        textRun('Keterangan', JENIUS_NEW.description, y, 8),
        textRun('Nominal', JENIUS_NEW.nominal, y, 8),
        textRun('Saldo', JENIUS_NEW.saldo, y, 8),
      );
    }
    y += 20;
  };

  const addBlockHeader = (account, currency) => {
    if (isOld) {
      addText(account, 40, 10, 18);
      addText(`Mata Uang : ${currency}`, 40, 9, 18);
    } else {
      addText(`${account} · ${currency}`, 40, 10, 22);
    }
    addColumnHeader();
  };

  const addSaldo = (label, value) => addText(`${label} : ${value}`, 40, 9, 16);

  const amountRuns = (amounts) => {
    const runs = [];
    if (isOld) {
      if (amounts.debit) runs.push(rightRun(amounts.debit, JENIUS_OLD.debitRight, y, 9));
      if (amounts.credit) runs.push(rightRun(amounts.credit, JENIUS_OLD.creditRight, y, 9));
      if (amounts.balance) runs.push(rightRun(amounts.balance, JENIUS_OLD.saldoRight, y, 9));
    } else {
      if (amounts.debit) runs.push(rightRun(`-${amounts.debit}`, JENIUS_NEW.nominalRight, y, 9));
      if (amounts.credit) runs.push(rightRun(`+${amounts.credit}`, JENIUS_NEW.nominalRight, y, 9));
      if (amounts.balance) runs.push(rightRun(amounts.balance, JENIUS_NEW.saldoRight, y, 9));
    }
    return runs;
  };

  const addRow = (date, description, amounts = {}) => {
    current.runs.push(
      textRun(date, 40, y, 9),
      textRun(description, 95, y, 9),
      ...amountRuns(amounts),
    );
    y += 16;
  };

  const addContinuation = (description, amounts = {}) => {
    const runs = [];
    if (description) runs.push(textRun(description, 95, y, 9));
    runs.push(...amountRuns(amounts));
    if (runs.length > 0) current.runs.push(...runs);
    y += 16;
  };

  const addSummary = () => {
    addText('Ringkasan Portofolio', 40, 10, 18);
    const lines = [
      'Rekening Utama IDR 9,840,000.00',
      'Saver IDR 4,250,000.00',
      'e-Card IDR 712,500.00',
      'Rekening Utama USD 85.00',
      ...(includeSgd ? ['Saver SGD 550.00'] : []),
      ...(options.summaryWithLinkedCard ? ['Kartu Kredit Tertaut · IDR'] : []),
      'Kartu Kredit Tertaut IDR 3,500,000.00',
    ];
    for (const line of lines) addText(line, 40, 9, 14);
    y += 8;
  };

  const closingFor = (account, currency, value) =>
    mismatch && mismatch.account === account && mismatch.currency === currency
      ? mismatch.closing
      : value;

  // Halaman 1: ringkasan portofolio (format lama) dan awal blok Rekening Utama IDR.
  startPage();
  if (isOld) addSummary();
  addBlockHeader('Rekening Utama', 'IDR');
  addSaldo('Saldo Awal', '12,500,000.00');
  addRow('02/11/2026', 'TRANSFER KE REKENING LAIN', {
    debit: '250,000.00',
    balance: '12,250,000.00',
  });
  addContinuation('A/N NASABAH CONTOH');
  addRow('03/11/2026', 'PEMBAYARAN BELANJA ONLINE', {
    debit: '125,000.00',
    balance: '12,125,000.00',
  });
  addContinuation('TOKO SINTETIS CONTOH');
  addRow('05/11/2026', 'TERIMA TRANSFER DARI REKENING LAIN', {
    credit: '1,000,000.00',
    balance: '13,125,000.00',
  });
  addRow('07/11/2026', 'TRANSFER KE SAVER SINTETIS');
  if (options.ambiguous) {
    if (isOld) {
      current.runs.push(
        textRun('Tanggal', JENIUS_NEW.date, y, 8),
        textRun('Keterangan', JENIUS_NEW.description, y, 8),
        textRun('Nominal', JENIUS_NEW.nominal, y, 8),
        textRun('Saldo', JENIUS_NEW.saldo, y, 8),
      );
    } else {
      current.runs.push(
        textRun('Tanggal', JENIUS_OLD.date, y, 8),
        textRun('Keterangan', JENIUS_OLD.description, y, 8),
        textRun('Debit', JENIUS_OLD.debit, y, 8),
        textRun('Kredit', JENIUS_OLD.credit, y, 8),
        textRun('Saldo', JENIUS_OLD.saldo, y, 8),
      );
    }
    y += 16;
  }
  finishPage(1);

  // Halaman 2: lanjutan baris lintas halaman, Saver IDR, dan awal e-Card IDR.
  startPage();
  addBlockHeader('Rekening Utama', 'IDR');
  addContinuation('LANJUTAN LINTAS HALAMAN', {
    debit: '2,000,000.00',
    balance: '11,125,000.00',
  });
  addRow('20/11/2026', 'PEMBAYARAN TAGIHAN KARTU', {
    debit: '1,285,000.00',
    balance: '9,840,000.00',
  });
  addSaldo('Saldo Akhir', closingFor('Rekening Utama', 'IDR', '9,840,000.00'));
  addBlockHeader('Saver', 'IDR');
  addSaldo('Saldo Awal', '4,000,000.00');
  addRow('07/11/2026', 'SETORAN DARI REKENING UTAMA', {
    credit: '350,000.00',
    balance: '4,350,000.00',
  });
  addRow('18/11/2026', 'PENARIKAN KE REKENING UTAMA', {
    debit: '100,000.00',
    balance: '4,250,000.00',
  });
  addSaldo('Saldo Akhir', closingFor('Saver', 'IDR', '4,250,000.00'));
  addBlockHeader('e-Card', 'IDR');
  addSaldo('Saldo Awal', '750,000.00');
  addRow('04/11/2026', 'PEMBELIAN KOPI SINTETIS', {
    debit: '50,000.00',
    balance: '700,000.00',
  });
  addRow('09/11/2026', 'PEMBELIAN TRANSPORTASI', {
    debit: '25,000.00',
    balance: '675,000.00',
  });
  finishPage(2);

  // Halaman 3: penutup e-Card IDR dan awal Rekening Utama USD.
  startPage();
  addBlockHeader('e-Card', 'IDR');
  addRow('12/11/2026', 'REFUND SINTETIS', {
    credit: '37,500.00',
    balance: '712,500.00',
  });
  addSaldo('Saldo Akhir', closingFor('e-Card', 'IDR', '712,500.00'));
  addBlockHeader('Rekening Utama', 'USD');
  addSaldo('Saldo Awal', '100.00');
  addRow('06/11/2026', 'PEMBELIAN LUAR NEGERI', {
    debit: '25.00',
    balance: '75.00',
  });
  addRow('08/11/2026', 'TERIMA TRANSFER USD', {
    credit: '30.00',
    balance: '105.00',
  });
  finishPage(3);

  // Halaman 4: penutup Rekening Utama USD, blok SGD opsional, dan ringkasan portofolio (format baru).
  startPage();
  addBlockHeader('Rekening Utama', 'USD');
  addRow('21/11/2026', 'BIAYA LAYANAN USD', {
    debit: '20.00',
    balance: '85.00',
  });
  addSaldo('Saldo Akhir', closingFor('Rekening Utama', 'USD', '85.00'));
  if (includeSgd) {
    addBlockHeader('Saver', 'SGD');
    addSaldo('Saldo Awal', '500.00');
    addRow('10/11/2026', 'SETORAN SGD SINTETIS', {
      credit: '50.00',
      balance: '550.00',
    });
    addSaldo('Saldo Akhir', closingFor('Saver', 'SGD', '550.00'));
  }
  if (!isOld) addSummary();
  finishPage(4);

  if (y >= 790) throw new Error('Tata letak fixture Jenius melewati batas halaman.');
  return buildPdf(pages, options.encrypt ? { encrypt: options.encrypt } : {});
}

const CARD = {
  purchase: 40,
  posted: 130,
  description: 205,
  nominal: 415,
  saldo: 515,
  nominalRight: 480,
  saldoRight: 585,
  headerTokens: ['Tanggal Belanja', 'Pembukuan', 'Keterangan', 'Nominal', 'Saldo'],
};

function formatMinorUs(minor) {
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}.${fraction}`;
}

/**
 * Laporan tagihan kartu kredit Jenius sintetis dua halaman (satu varian, format baru).
 * Memuat metadata kartu (tanggal cetak, jatuh tempo, periode tagihan), siklus cetak
 * tanggal 26, ringkasan tagihan yang tidak boleh dihitung sebagai transaksi, nominal
 * asal + kurs, serta baris lanjutan. Opsi `rollover` memakai tagihan cetak 26/01/2026
 * dengan periode 26/12/2025 - 25/01/2026 dan tanggal transaksi DD/MM tanpa tahun.
 * Tidak memakai data nyata; nomor kartu hanya placeholder sintetis.
 * @param {{
 *   rollover?: boolean,
 *   includeOctoberPurchase?: boolean,
 *   includeOutOfPeriodRow?: boolean,
 *   repaymentOnly?: boolean,
 *   noInterestFee?: boolean,
 *   omitBalances?: boolean,
 *   hideCardTail?: boolean,
 *   omitMetaDates?: boolean,
 *   omitRate?: boolean,
 *   mismatchClosing?: string | null,
 *   mismatchDebitTotal?: string | null,
 * }} [options]
 * @returns {Uint8Array}
 */
export function buildJeniusCreditCardPdf(options = {}) {
  const rollover = options.rollover === true;
  const omitBalances = options.omitBalances === true;
  const hideCardTail = options.hideCardTail === true;
  const omitMetaDates = options.omitMetaDates === true;
  const periodRaw = rollover ? '26/12/2025 - 25/01/2026' : '26/10/2026 - 25/11/2026';
  const statementDateRaw = rollover ? '26/01/2026' : '26/11/2026';
  const dueDateRaw = rollover ? '11/02/2026' : '11/12/2026';

  /** @type {{ date: string, posted: string, desc: string, cont?: string, category: 'purchase'|'repayment'|'interest'|'fee', minor: number, origin?: { currency: string, amountText: string, rateText?: string }, deferOrigin?: boolean }[]} */
  let rows;
  if (rollover) {
    rows = [
      {
        date: '28/12',
        posted: '29/12',
        desc: 'BELANJA AKHIR TAHUN CONTOH',
        category: 'purchase',
        minor: -25000000,
      },
      {
        date: '02/01',
        posted: '03/01',
        desc: 'BELANJA AWAL TAHUN CONTOH',
        category: 'purchase',
        minor: -10000000,
      },
      {
        date: '05/01',
        posted: '05/01',
        desc: 'PEMBAYARAN TAGIHAN',
        category: 'repayment',
        minor: 50000000,
      },
    ];
  } else if (options.repaymentOnly) {
    rows = [
      {
        date: '05/11',
        posted: '05/11',
        desc: 'PEMBAYARAN TAGIHAN',
        category: 'repayment',
        minor: 150000000,
      },
    ];
  } else {
    rows = [];
    if (options.includeOctoberPurchase) {
      rows.push({
        date: '29/10',
        posted: '30/10',
        desc: 'BELANJA LINTAS BULAN CONTOH',
        category: 'purchase',
        minor: -10000000,
      });
    }
    rows.push(
      {
        date: '21/11',
        posted: '25/11',
        desc: 'LANGGANAN KONTEN DIGITAL',
        cont: 'CONTOH BULANAN',
        category: 'purchase',
        minor: -14900000,
      },
      {
        date: '23/11',
        posted: '25/11',
        desc: 'LAYANAN AWAN CONTOH',
        category: 'purchase',
        minor: -20312500,
        origin: {
          currency: 'USD',
          amountText: '12.50',
          rateText: options.omitRate ? undefined : 'Rp16.250,00',
        },
        deferOrigin: true,
      },
      {
        date: '05/11',
        posted: '05/11',
        desc: 'PEMBAYARAN TAGIHAN',
        category: 'repayment',
        minor: options.overpay ? 250000000 : 150000000,
      },
    );
    if (!options.noInterestFee) {
      rows.push(
        {
          date: '25/11',
          posted: '25/11',
          desc: 'BUNGA PEMBELIAN',
          category: 'interest',
          minor: -4500000,
        },
        {
          date: '25/11',
          posted: '25/11',
          desc: 'BIAYA ADMINISTRASI',
          category: 'fee',
          minor: -2500000,
        },
      );
    }
  }

  const sumCategory = (category) =>
    rows
      .filter((row) => row.category === category)
      .reduce((total, row) => total + Math.abs(row.minor), 0);
  const purchaseTotal = sumCategory('purchase');
  const repaymentTotal = sumCategory('repayment');
  const interestTotal = sumCategory('interest');
  const feeTotal = sumCategory('fee');
  const openingMinor = rollover ? 100000000 : 180000000;
  const closingMinor = openingMinor + purchaseTotal + interestTotal + feeTotal - repaymentTotal;
  const closingText = options.mismatchClosing ?? formatMinorUs(closingMinor);

  const pages = [];
  let current = null;
  let y = 0;

  const startPage = (pageNumber) => {
    current = { runs: [] };
    pages.push(current);
    current.runs.push(
      textRun('JENIUS', 40, 36, 11),
      textRun('KARTU KREDIT', 40, 52, 10),
      textRun('LAPORAN TAGIHAN KARTU KREDIT', 40, 66, 10),
      textRun(`Halaman ${pageNumber} dari 2`, 470, 36, 9),
    );
    let headerY = 82;
    const addHeader = (text) => {
      current.runs.push(textRun(text, 40, headerY, 9));
      headerY += 14;
    };
    addHeader('Nama : NASABAH CONTOH');
    if (!hideCardTail) addHeader('Nomor Kartu : 0000 0000 0000 8842');
    addHeader('Mata Uang : IDR');
    if (!omitMetaDates) {
      addHeader(`Tanggal Cetak : ${statementDateRaw}`);
      addHeader(`Jatuh Tempo : ${dueDateRaw}`);
    }
    addHeader(`Periode Tagihan : ${periodRaw}`);
    y = headerY + 14;
    current.runs.push(textRun(`Dicetak tanggal ${statementDateRaw}`, 40, 812, 8));
  };

  const addColumnHeader = () => {
    current.runs.push(
      textRun(CARD.headerTokens[0], CARD.purchase, y, 8),
      textRun(CARD.headerTokens[1], CARD.posted, y, 8),
      textRun(CARD.headerTokens[2], CARD.description, y, 8),
      textRun(CARD.headerTokens[3], CARD.nominal, y, 8),
      textRun(CARD.headerTokens[4], CARD.saldo, y, 8),
    );
    y += 20;
  };

  const addRowLine = (date, posted, desc, nominalMinor) => {
    current.runs.push(
      textRun(date, CARD.purchase, y, 9),
      textRun(posted, CARD.posted, y, 9),
      textRun(desc, CARD.description, y, 9),
      rightRun(formatMinorUs(nominalMinor), CARD.nominalRight, y, 9),
    );
    y += 16;
  };

  const addTextContinuation = (text, x = CARD.description) => {
    current.runs.push(textRun(text, x, y, 9));
    y += 14;
  };

  const originText = (origin) =>
    origin.rateText
      ? `Asal ${origin.currency} ${origin.amountText} · kurs ${origin.rateText}`
      : `Asal ${origin.currency} ${origin.amountText} · kurs tidak tersedia`;

  // Ringkasan tagihan: hanya untuk opening/closing/totals, bukan transaksi.
  const summaryLines = [];
  if (!omitBalances) {
    summaryLines.push(['Tagihan Sebelumnya', formatMinorUs(openingMinor)]);
    if (options.conflictingOpening) {
      summaryLines.push(['Tagihan Sebelumnya', options.conflictingOpening]);
    }
  }
  if (purchaseTotal > 0) {
    summaryLines.push([
      'Total Pembelian',
      options.mismatchDebitTotal ?? formatMinorUs(purchaseTotal),
    ]);
  }
  if (repaymentTotal > 0) summaryLines.push(['Total Pembayaran', formatMinorUs(repaymentTotal)]);
  if (interestTotal > 0) summaryLines.push(['Total Bunga', formatMinorUs(interestTotal)]);
  if (feeTotal > 0) summaryLines.push(['Total Biaya', formatMinorUs(feeTotal)]);
  if (!omitBalances) summaryLines.push(['Tagihan Baru', closingText]);
  const emitSummary = () => {
    addTextContinuation('Ringkasan Tagihan');
    for (const [label, value] of summaryLines) {
      current.runs.push(textRun(`${label} : ${value}`, 40, y, 9));
      y += 14;
    }
  };

  // Halaman 1
  startPage(1);
  addColumnHeader();
  const deferredIndex = rows.findIndex((row) => row.deferOrigin);
  const page1Count = deferredIndex >= 0 ? deferredIndex + 1 : Math.max(1, rows.length - 1);
  const page1Rows = rows.slice(0, page1Count);
  const page2Rows = rows.slice(page1Count);
  for (const row of page1Rows) {
    addRowLine(row.date, row.posted, row.desc, row.minor);
    if (row.cont) addTextContinuation(row.cont);
  }
  if (options.repeatSummary) emitSummary();

  // Halaman 2
  startPage(2);
  addColumnHeader();
  const deferredRow = deferredIndex >= 0 ? rows[deferredIndex] : undefined;
  if (deferredRow?.origin) {
    addTextContinuation(originText(deferredRow.origin));
  }
  if (options.includeOutOfPeriodRow) {
    addRowLine('26/11', '26/11', 'BELANJA SETELAH CUT OFF', -1000000);
  }
  for (const row of page2Rows) {
    addRowLine(row.date, row.posted, row.desc, row.minor);
    if (row.cont) addTextContinuation(row.cont);
  }

  emitSummary();

  if (y >= 790) throw new Error('Tata letak fixture Jenius CC melewati batas halaman.');
  return buildPdf(pages);
}

const GOPAY = {
  date: 40,
  time: 110,
  method: 170,
  description: 275,
  nominal: 440,
  nominalRight: 560,
  headerTokens: ['Tanggal', 'Jam', 'Metode', 'Keterangan', 'Nominal'],
};

function formatSignedUs(minor) {
  return `${minor > 0 ? '+' : ''}${formatMinorUs(minor)}`;
}

/**
 * Laporan mutasi GoPay sintetis tiga halaman dengan dua blok dompet:
 * `Dompet : GoPay Saldo` dan `Dompet : GoPay Tabungan`. Baris transaksi memuat
 * tanggal, jam, metode, keterangan, dan nominal bertanda; ID transaksi tercetak
 * di baris terpisah dan dapat terpotong lintas baris maupun lintas halaman.
 * Header dan header kolom berulang di setiap halaman; ringkasan footer dipakai
 * untuk validasi, bukan transaksi. Tidak memakai data nyata.
 * @param {{
 *   omitOneId?: boolean,
 *   omitBalances?: boolean,
 *   mismatchClosing?: string | null,
 *   mismatchTotalMasuk?: string | null,
 *   mismatchCount?: string | null,
 * }} [options]
 * @returns {Uint8Array}
 */
export function buildGoPayStatementPdf(options = {}) {
  const omitBalances = options.omitBalances === true;
  const pages = [];
  let current = null;
  let y = 0;

  const startPage = (pageNumber) => {
    current = { runs: [] };
    pages.push(current);
    current.runs.push(
      textRun('GOPAY', 40, 36, 11),
      textRun('LAPORAN MUTASI GOPAY', 40, 52, 10),
      textRun('Nama : NASABAH CONTOH', 40, 68, 9),
      textRun('Periode : 01/12/2026 - 31/12/2026', 40, 82, 9),
      textRun('Mata Uang : IDR', 40, 96, 9),
      textRun(`Halaman ${pageNumber} dari 3`, 470, 36, 9),
      textRun('Dicetak tanggal 31/12/2026', 40, 812, 8),
    );
    y = 130;
  };

  const addBlockHeading = (account) => {
    current.runs.push(textRun(`Dompet : ${account}`, 40, y, 10));
    y += 18;
    addColumnHeader();
  };

  const addColumnHeader = () => {
    current.runs.push(
      textRun(GOPAY.headerTokens[0], GOPAY.date, y, 8),
      textRun(GOPAY.headerTokens[1], GOPAY.time, y, 8),
      textRun(GOPAY.headerTokens[2], GOPAY.method, y, 8),
      textRun(GOPAY.headerTokens[3], GOPAY.description, y, 8),
      textRun(GOPAY.headerTokens[4], GOPAY.nominal, y, 8),
    );
    y += 20;
  };

  const emitIdLines = (row) => {
    const skipId = options.omitOneId === true && row.omitId === true;
    if (skipId || !row.idParts) return;
    current.runs.push(textRun(`ID Transaksi : ${row.idParts[0]}`, 40, y, 8));
    y += 14;
    for (const part of row.idParts.slice(1)) {
      current.runs.push(textRun(part, 40, y, 8));
      y += 14;
    }
  };

  const emitRow = (row) => {
    current.runs.push(
      textRun(row.date, GOPAY.date, y, 9),
      textRun(row.time, GOPAY.time, y, 9),
      textRun(row.method, GOPAY.method, y, 9),
      textRun(row.desc, GOPAY.description, y, 9),
      rightRun(formatSignedUs(row.minor), GOPAY.nominalRight, y, 9),
    );
    y += 16;
    emitIdLines(row);
  };

  // Baris tanggal + keterangan dulu; jam, metode, dan nominal pada baris lanjutan terpisah.
  const emitSplitRow = (row) => {
    current.runs.push(
      textRun(row.date, GOPAY.date, y, 9),
      textRun(row.desc, GOPAY.description, y, 9),
    );
    y += 16;
    current.runs.push(
      textRun(row.time, GOPAY.time, y, 9),
      textRun(row.method, GOPAY.method, y, 9),
      rightRun(formatSignedUs(row.minor), GOPAY.nominalRight, y, 9),
    );
    y += 16;
    emitIdLines(row);
  };

  const emitSummary = (rows, openingMinor, overrides = {}) => {
    const credit = rows.filter((row) => row.minor > 0).reduce((total, row) => total + row.minor, 0);
    const debit = rows
      .filter((row) => row.minor < 0)
      .reduce((total, row) => total + Math.abs(row.minor), 0);
    const closing = openingMinor + credit - debit;
    const lines = [];
    if (!omitBalances) lines.push(['SALDO AWAL', formatMinorUs(openingMinor)]);
    lines.push(['TOTAL MASUK', overrides.credit ?? formatMinorUs(credit)]);
    lines.push(['TOTAL KELUAR', overrides.debit ?? formatMinorUs(debit)]);
    if (!omitBalances) lines.push(['SALDO AKHIR', overrides.closing ?? formatMinorUs(closing)]);
    lines.push(['JUMLAH TRANSAKSI', overrides.count ?? String(rows.length)]);
    for (const [label, value] of lines) {
      current.runs.push(textRun(`${label} : ${value}`, 40, y, 9));
      y += 14;
    }
    y += 10;
  };

  const saldoRows = [
    {
      date: '02/12/2026',
      time: '09:15',
      method: 'QRIS',
      desc: 'PEMBAYARAN QRIS KEDAI SINTETIS',
      minor: -3200000,
      idParts: ['GP-20261202-0001'],
    },
    {
      date: '05/12/2026',
      time: '21:40',
      method: 'GoPay Saldo',
      desc: 'TOP UP DARI BANK SINTETIS',
      minor: 25000000,
      idParts: ['GP-20261205-00', '02'],
    },
    {
      date: '07/12/2026',
      time: '12:05',
      method: 'GoPay Later',
      desc: 'PEMBAYARAN GOPAY LATER SINTETIS',
      minor: -12500000,
      idParts: ['GP-20261207-00'],
    },
    {
      date: '10/12/2026',
      time: '08:30',
      method: 'QRIS',
      desc: 'PEMBAYARAN QRIS TOKO SINTETIS',
      minor: -4500000,
      idParts: ['GP-20261210-0004'],
      omitId: true,
    },
    {
      date: '20/12/2026',
      time: '10:00',
      method: 'GoPay Saldo',
      desc: 'BUNGA GOPAY SINTETIS',
      minor: 150000,
      idParts: ['GP-20261220-0005'],
    },
    {
      date: '20/12/2026',
      time: '10:05',
      method: 'GoPay Saldo',
      desc: 'PAJAK BUNGA GOPAY SINTETIS',
      minor: -30000,
      idParts: ['GP-20261220-0006'],
    },
  ];
  const tabunganRows = [
    {
      date: '01/12/2026',
      time: '08:00',
      method: 'GoPay Saldo',
      desc: 'SETORAN DARI GOPAY SALDO SINTETIS',
      minor: 10000000,
      idParts: ['GT-20261201-0001'],
    },
    {
      date: '15/12/2026',
      time: '19:20',
      method: 'GoPay Tabungan',
      desc: 'PEMBELIAN SINTETIS DARI TABUNGAN',
      minor: -5000000,
      idParts: ['GT-20261215-0002'],
    },
    {
      date: '31/12/2026',
      time: '23:59:59',
      method: 'GoPay Tabungan',
      desc: 'BUNGA TABUNGAN GOPAY SINTETIS',
      minor: 200000,
      idParts: ['GT-20261231-0003'],
    },
    {
      date: '31/12/2026',
      time: '23:59:59',
      method: 'GoPay Tabungan',
      desc: 'PAJAK BUNGA TABUNGAN SINTETIS',
      minor: -40000,
      idParts: ['GT-20261231-0004'],
    },
  ];

  // Halaman 1: awal blok GoPay Saldo; ID transaksi ketiga dimulai di sini.
  startPage(1);
  addBlockHeading('GoPay Saldo');
  if (options.splitFieldsForFirstRow) emitSplitRow(saldoRows[0]);
  else emitRow(saldoRows[0]);
  if (options.proseAfterId) {
    current.runs.push(textRun('KETERANGAN TAMBAHAN BUKAN ID', 40, y, 8));
    y += 14;
  }
  emitRow(saldoRows[1]);
  emitRow(saldoRows[2]);

  // Halaman 2: lanjutan ID lintas halaman, sisa GoPay Saldo + ringkasan, lalu awal GoPay Tabungan.
  startPage(2);
  if (options.repeatBlockHeadingOnPage2) {
    current.runs.push(textRun('Dompet : GoPay Saldo', 40, y, 10));
    y += 18;
  }
  addColumnHeader();
  current.runs.push(textRun('03', 40, y, 8));
  y += 14;
  for (const row of saldoRows.slice(3)) emitRow(row);
  emitSummary(saldoRows, 15000000, {
    ...(options.mismatchClosing ? { closing: options.mismatchClosing } : {}),
    ...(options.mismatchTotalMasuk ? { credit: options.mismatchTotalMasuk } : {}),
    ...(options.mismatchCount ? { count: options.mismatchCount } : {}),
  });
  addBlockHeading('GoPay Tabungan');
  emitRow(tabunganRows[0]);

  // Halaman 3: lanjutan GoPay Tabungan dan ringkasannya.
  startPage(3);
  addColumnHeader();
  for (const row of tabunganRows.slice(1)) emitRow(row);
  emitSummary(tabunganRows, 50000000);

  if (y >= 790) throw new Error('Tata letak fixture GoPay melewati batas halaman.');
  return buildPdf(pages);
}

/**
 * Riwayat pesanan Gojek sintetis dua halaman berisi lima pesanan (ditambah satu
 * pesanan opsional tanpa metode/nomor/jam). Setiap pesanan ditulis sebagai blok
 * berlabel, termasuk baris alamat sintetis yang wajib dibuang parser. Nomor
 * pesanan pertama terpotong lintas baris dan pesanan ketiga terpotong lintas
 * halaman; waktu memakai campuran format AM/PM dan 24 jam. Footer ringkasan
 * memuat JUMLAH PESANAN dan TOTAL PESANAN. Tidak memakai data nyata.
 * @param {{
 *   empty?: boolean,
 *   sparseOrder?: boolean,
 *   currency?: string,
 *   mismatchCount?: string | null,
 *   mismatchTotal?: string | null,
 * }} [options]
 * @returns {Uint8Array}
 */
export function buildGojekOrderHistoryPdf(options = {}) {
  const currency = options.currency ?? 'IDR';
  const empty = options.empty === true;
  const orders = empty
    ? []
    : [
        {
          numberWrap: ['ORD-20261221-', '0042'],
          when: '21/12/2026 7:42 AM',
          service: 'GoRide',
          method: 'GoPay',
          desc: 'Perjalanan GoRide',
          totalMinor: 3200000,
          addresses: [
            'Alamat Jemput : Jl. Contoh Sintetis No. 10',
            'Alamat Tujuan : Jl. Tujuan Sintetis No. 20',
          ],
        },
        {
          number: 'ORD-20261221-0057',
          when: '21/12/2026 12:15 PM',
          service: 'GoFood',
          method: 'GoPay',
          desc: 'Warung Sintetis Contoh',
          totalMinor: 7850000,
          addresses: [
            'Alamat Jemput : Jl. Contoh Sintetis No. 10',
            'Alamat Pengantaran : Jl. Pengantaran Sintetis No. 40',
            'Blok Alamat Sintetis A/2',
          ],
        },
        {
          pageBreakNumber: 'ORD-20261220-',
          numberTail: '0031',
          when: '20/12/2026 8:05 PM',
          service: 'GoSend',
          method: 'Tunai',
          desc: 'Kirim Paket Sintetis',
          totalMinor: 2100000,
          addresses: [
            'Alamat Jemput : Jl. Contoh Sintetis No. 10',
            'Alamat Tujuan : Jl. Tujuan Sintetis No. 20',
          ],
        },
        {
          number: 'ORD-20261205-0088',
          when: '05/12/2026 00:05',
          service: 'GoCar',
          method: 'Kartu Kredit',
          desc: 'GoCar Sintetis',
          totalMinor: 4500000,
          addresses: [
            'Alamat Jemput : Jl. Contoh Sintetis No. 10',
            'Alamat Tujuan : Jl. Tujuan Sintetis No. 20',
          ],
        },
        {
          number: 'ORD-20261206-0091',
          when: '06/12/2026 12:10',
          service: 'GoRide',
          method: 'GoPay',
          desc: 'GoRide Sintetis Kedua',
          totalMinor: 1800000,
          addresses: [
            'Alamat Jemput : Jl. Contoh Sintetis No. 10',
            'Alamat Tujuan : Jl. Tujuan Sintetis No. 20',
          ],
        },
        ...(options.sparseOrder
          ? [
              {
                when: '22/12/2026',
                service: 'GoFood',
                desc: 'Tanpa Metode',
                totalMinor: 1500000,
                addresses: [],
              },
            ]
          : []),
      ];

  const totalPages = empty ? 1 : 2;
  const pages = [];
  let current = null;
  let y = 0;

  const startPage = (pageNumber) => {
    current = { runs: [] };
    pages.push(current);
    current.runs.push(
      textRun('GOJEK', 40, 36, 11),
      textRun('RIWAYAT PESANAN GOJEK', 40, 52, 10),
      textRun('Nama : NASABAH CONTOH', 40, 68, 9),
      textRun('Periode : 01/12/2026 - 31/12/2026', 40, 82, 9),
      textRun(`Mata Uang : ${currency}`, 40, 96, 9),
      textRun(`Halaman ${pageNumber} dari ${totalPages}`, 470, 36, 9),
      textRun('Dicetak tanggal 31/12/2026', 40, 812, 8),
    );
    y = 130;
  };

  const addLine = (text, size = 9, step = 14) => {
    current.runs.push(textRun(text, 40, y, size));
    y += step;
  };

  const withZone = (when) => (options.timeZone ? `${when} ${options.timeZone}` : when);
  const emitOrder = (order, index) => {
    if (!options.omitOrderSeparators) addLine(`PESANAN ${index + 1}`, 10, 18);
    if (index === 0 && options.numberSplitWithoutHyphen) {
      addLine('No. Pesanan : ORD-20261221');
      addLine('-0042');
    } else if (order.numberWrap) {
      addLine(`No. Pesanan : ${order.numberWrap[0]}`);
      addLine(order.numberWrap[1]);
    } else if (order.number) {
      addLine(`No. Pesanan : ${order.number}`);
    }
    addLine(`Waktu : ${withZone(order.when)}`);
    addLine(`Layanan : ${order.service}`);
    if (order.method) addLine(`Metode Pembayaran : ${order.method}`);
    addLine(`Keterangan : ${order.desc}`);
    addLine(`Total : ${formatMinorUs(order.totalMinor)}`);
    for (const address of order.addresses) addLine(address, 8, 13);
    y += 4;
  };

  if (empty) {
    startPage(1);
    addLine('JUMLAH PESANAN : 0');
    addLine('TOTAL PESANAN : 0.00');
  } else {
    // Halaman 1: pesanan 1 & 2 utuh; pesanan 3 hanya judul dan awal nomor pesanan.
    startPage(1);
    emitOrder(orders[0], 0);
    emitOrder(orders[1], 1);
    if (!options.omitOrderSeparators) addLine('PESANAN 3', 10, 18);
    addLine(`No. Pesanan : ${orders[2].pageBreakNumber}`);

    // Halaman 2: lanjutan nomor pesanan 3, sisa pesanan, dan ringkasan.
    startPage(2);
    addLine(orders[2].numberTail);
    addLine(`Waktu : ${withZone(orders[2].when)}`);
    addLine(`Layanan : ${orders[2].service}`);
    if (orders[2].method) addLine(`Metode Pembayaran : ${orders[2].method}`);
    addLine(`Keterangan : ${orders[2].desc}`);
    addLine(`Total : ${formatMinorUs(orders[2].totalMinor)}`);
    for (const address of orders[2].addresses) addLine(address, 8, 13);
    y += 4;
    for (let index = 3; index < orders.length; index += 1) emitOrder(orders[index], index);

    const totalMinor = orders.reduce((sum, order) => sum + order.totalMinor, 0);
    addLine('JUMLAH PESANAN : ' + (options.mismatchCount ?? String(orders.length)));
    addLine('TOTAL PESANAN : ' + (options.mismatchTotal ?? formatMinorUs(totalMinor)));
  }

  if (y >= 790) throw new Error('Tata letak fixture Gojek melewati batas halaman.');
  return buildPdf(pages);
}
