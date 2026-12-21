import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';

import { readBatch } from './import';
import {
  formatMinor,
  formatMoney,
  formatSignedMoney,
  formatUnsignedMoney,
  type ImportResult,
  type MutationEntryType,
  type Row,
  type Statement,
  type StatementPeriod,
  type Warning,
} from './model';
import {
  classifyResult,
  formatPeriod,
  summarizeBatch,
  type BatchSummary,
  type CurrencyTotal,
  type Verdict,
} from './summary';

type StatusTone = 'ok' | 'warning' | 'danger' | 'muted';

const VERDICT_META: Record<Verdict, { label: string; tone: StatusTone }> = {
  verified: { label: 'Terverifikasi', tone: 'ok' },
  mismatch: { label: 'Perlu ditinjau', tone: 'warning' },
  unverified: { label: 'Perlu ditinjau', tone: 'warning' },
  rejected: { label: 'Ditolak', tone: 'danger' },
};

const SUMMARY_BUCKETS: { verdict: Verdict; title: string; tone: StatusTone }[] = [
  { verdict: 'verified', title: 'Terverifikasi', tone: 'ok' },
  { verdict: 'mismatch', title: 'Selisih', tone: 'danger' },
  { verdict: 'unverified', title: 'Belum terverifikasi', tone: 'warning' },
  { verdict: 'rejected', title: 'Ditolak', tone: 'muted' },
];

const REJECTION_REASONS: Partial<Record<Warning['code'], string>> = {
  'ambiguous-variant': 'Varian laporan ambigu',
  'encrypted-pdf': 'Terkunci kata sandi',
  'scanned-pdf': 'PDF pindai tanpa teks',
  'unknown-format': 'Format laporan tidak dikenal',
  'invalid-pdf': 'Berkas rusak atau bukan PDF',
  'amount-overflow': 'Nominal melebihi batas hitung aman',
};

interface ValidationSummary {
  tone: 'ok' | 'warning' | 'danger';
  label: string;
}

function formatDisplayDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  if (!year || !month || !day) return isoDate;
  return `${day}/${month}/${year}`;
}

function variantLabel(variant: string): string {
  if (variant === 'rekening-tahapan') return 'Rekening Tahapan';
  if (variant === 'rekening-koran') return 'Rekening Koran';
  if (variant === 'rekening-tabungan') return 'Rekening Tabungan';
  return variant;
}

const ENTRY_TYPE_LABELS: Partial<Record<MutationEntryType, string>> = {
  transfer: 'Transfer',
  payment: 'Pembayaran',
  interest: 'Bunga',
  tax: 'Pajak',
};

function EntryTypeTag({ type }: { type?: MutationEntryType }) {
  const label = type ? ENTRY_TYPE_LABELS[type] : undefined;
  if (!type || !label) return null;
  return <span className={`entry-tag entry-tag-${type}`}>{label}</span>;
}

function countTransactions(result: ImportResult): number {
  return result.statements.reduce((total, statement) => total + statement.rows.length, 0);
}

function validationSummary(warnings: Warning[]): ValidationSummary | null {
  if (warnings.some((warning) => warning.code === 'balance-mismatch')) {
    return { tone: 'danger', label: 'Saldo tidak cocok' };
  }
  if (
    warnings.some(
      (warning) => warning.code === 'total-mismatch' || warning.code === 'count-mismatch',
    )
  ) {
    return { tone: 'warning', label: 'Total tidak cocok' };
  }
  if (warnings.some((warning) => warning.code === 'balance-unverified')) {
    return { tone: 'warning', label: 'Saldo belum terverifikasi' };
  }
  if (warnings.some((warning) => warning.code === 'no-transactions')) return null;
  if (warnings.length > 0) return { tone: 'warning', label: 'Perlu ditinjau' };
  return { tone: 'ok', label: 'Saldo cocok' };
}

function periodPhrase(period: StatementPeriod | undefined): string {
  const formatted = formatPeriod(period);
  return formatted === 'Tidak tersedia' ? 'Periode tidak tersedia' : `Periode ${formatted}`;
}

function metaLine(result: ImportResult): string {
  const parts: string[] = [];
  const statements = result.statements;
  if (statements.length === 0) {
    parts.push('Tidak ada transaksi terbaca');
    parts.push('Periode tidak tersedia');
  } else {
    const providers = [...new Set(statements.map((statement) => statement.provider))].join(', ');
    const variants = [
      ...new Set(statements.map((statement) => variantLabel(statement.variant))),
    ].join(', ');
    parts.push(`${providers} · ${variants}`);
    const periods = [...new Set(statements.map((statement) => periodPhrase(statement.period)))];
    parts.push(periods.join(', '));
    parts.push(`${countTransactions(result)} transaksi`);
  }
  if (result.pageCount !== undefined) parts.push(`${result.pageCount} halaman`);
  return parts.join(' · ');
}

function rejectionReason(result: ImportResult): string {
  for (const warning of result.warnings) {
    const reason = REJECTION_REASONS[warning.code];
    if (reason) return reason;
  }
  if (result.status === 'locked') return 'Terkunci kata sandi';
  if (result.status === 'scan') return 'PDF pindai tanpa teks';
  if (result.status === 'unknown') return 'Format laporan tidak dikenal';
  if (result.status === 'invalid') return 'Berkas rusak atau bukan PDF';
  return 'Tidak dapat dibaca';
}

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 32 32" width="26" height="26" fill="none">
        <path
          d="M8 22c3.5-8 7.8-11.2 15-12"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <circle cx="8" cy="22" r="2.7" fill="currentColor" />
        <path
          d="M17.5 21.5c3-1.2 5.6-3.6 7-6.6"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.65"
        />
        <circle cx="24.5" cy="15" r="2.3" stroke="currentColor" strokeWidth="2" />
      </svg>
    </span>
  );
}

function UploadIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 16V5" />
      <path d="m7.5 9.5 4.5-4.5 4.5 4.5" />
      <path d="M5 19h14" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5 12.5 4.3 4.3L19 7" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4.5 21 19.5H3L12 4.5Z" />
      <path d="M12 10v4.2" />
      <circle cx="12" cy="16.8" r="0.6" fill="currentColor" />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6.5 3.5h7l4 4v13h-11v-17Z" />
      <path d="M13.5 3.5v4h4" />
      <path d="M9.2 12h5.6M9.2 15.4h5.6" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4.5 7h15" />
      <path d="M9.5 7V4.8h5V7" />
      <path d="m6.8 7 .8 12h8.8l.8-12" />
    </svg>
  );
}

function StatusBadge({ verdict }: { verdict: Verdict }) {
  const meta = VERDICT_META[verdict];
  return (
    <span
      className={`status-badge status-${meta.tone}`}
      aria-label={`Status berkas: ${meta.label}`}
    >
      <span className="status-dot" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

function LedgerTable({ rows, fileName }: { rows: Row[]; fileName: string }) {
  return (
    <div className="table-scroll">
      <table className="ledger-table">
        <caption className="sr-only">Mutasi rekening dari berkas {fileName}</caption>
        <thead>
          <tr>
            <th scope="col">Tanggal</th>
            <th scope="col">Keterangan</th>
            <th scope="col" className="num">
              Debit
            </th>
            <th scope="col" className="num">
              Kredit
            </th>
            <th scope="col" className="num">
              Nominal
            </th>
            <th scope="col" className="num">
              Saldo
            </th>
            <th scope="col">Sumber</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.date}-${index}`}>
              <td className="cell-date">
                <time dateTime={row.date}>{formatDisplayDate(row.date)}</time>
              </td>
              <td className="cell-desc">
                <EntryTypeTag type={row.entryType} /> {row.description || 'Tanpa keterangan'}
              </td>
              <td className="num cell-debit">
                {row.kind === 'debit' ? (
                  formatUnsignedMoney(row.amount)
                ) : (
                  <span className="dash" aria-label="tidak ada">
                    —
                  </span>
                )}
              </td>
              <td className="num cell-credit">
                {row.kind === 'credit' ? (
                  formatUnsignedMoney(row.amount)
                ) : (
                  <span className="dash" aria-label="tidak ada">
                    —
                  </span>
                )}
              </td>
              <td className={`num cell-nominal nominal-${row.kind}`}>
                {formatSignedMoney(row.amount)}
              </td>
              <td className="num cell-balance">
                {row.balance ? (
                  formatMoney(row.balance)
                ) : (
                  <span className="missing">Tidak tersedia</span>
                )}
              </td>
              <td className="cell-source">
                <span className="source-file">{fileName}</span>
                <span className="source-page">
                  Halaman {row.pages.length > 0 ? row.pages.join(', ') : 'tidak diketahui'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StatementBlock({
  statement,
  fileName,
  validation,
}: {
  statement: Statement;
  fileName: string;
  validation: ValidationSummary | null;
}) {
  return (
    <div className="statement">
      <div className="statement-summary">
        <dl className="balance-facts">
          <div className="fact">
            <dt>Saldo awal</dt>
            <dd>
              {statement.openingBalance ? formatMoney(statement.openingBalance) : 'Tidak tersedia'}
            </dd>
          </div>
          <span className="fact-arrow" aria-hidden="true">
            →
          </span>
          <div className="fact">
            <dt>Saldo akhir</dt>
            <dd>
              {statement.closingBalance ? formatMoney(statement.closingBalance) : 'Tidak tersedia'}
            </dd>
          </div>
        </dl>
        {validation && (
          <span className={`validation validation-${validation.tone}`}>
            {validation.tone === 'ok' ? <CheckIcon /> : <WarningIcon />}
            {validation.label}
          </span>
        )}
      </div>
      {statement.rows.length > 0 && <LedgerTable rows={statement.rows} fileName={fileName} />}
    </div>
  );
}

function WarningList({ warnings }: { warnings: Warning[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="warnings" aria-label="Catatan pemeriksaan">
      <p className="warnings-title">
        <WarningIcon />
        Catatan pemeriksaan
      </p>
      <ul>
        {warnings.map((warning, index) => (
          <li key={`${warning.code}-${index}`}>
            <span>{warning.message}</span>
            {warning.page !== undefined && (
              <span className="page-chip">Halaman {warning.page}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ResultCard({ result }: { result: ImportResult }) {
  const verdict = classifyResult(result);
  const meta = VERDICT_META[verdict];
  const statementsWithRows = result.statements.filter((statement) => statement.rows.length > 0);
  const validation = verdict === 'rejected' ? null : validationSummary(result.warnings);
  const reason = verdict === 'rejected' ? rejectionReason(result) : null;

  return (
    <article
      className="result-card"
      aria-label={`Hasil untuk ${result.fileName}`}
      data-verdict={verdict}
    >
      <header className="result-head">
        <span className="file-mark" aria-hidden="true">
          <FileIcon />
        </span>
        <div className="file-info">
          <h3>{result.fileName}</h3>
          <p className="file-meta">{metaLine(result)}</p>
        </div>
        <div className="result-status">
          <StatusBadge verdict={verdict} />
          {reason && <span className="status-reason">{reason}</span>}
        </div>
      </header>

      {statementsWithRows.length > 0 ? (
        <>
          {statementsWithRows.map((statement, index) => (
            <StatementBlock
              key={`${statement.provider}-${statement.variant}-${index}`}
              statement={statement}
              fileName={result.fileName}
              validation={index === 0 ? validation : null}
            />
          ))}
          <WarningList warnings={result.warnings} />
        </>
      ) : (
        <div className="result-body">
          <div
            className={`notice notice-${meta.tone}`}
            role={verdict === 'rejected' ? 'alert' : 'status'}
          >
            <span className="notice-icon">
              {meta.tone === 'ok' ? <CheckIcon /> : <WarningIcon />}
            </span>
            <div>
              <strong>Tidak ada transaksi untuk ditampilkan.</strong>
              {result.warnings.map((warning, index) => (
                <p key={`${warning.code}-${index}`}>{warning.message}</p>
              ))}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

function CurrencyLines({ totals }: { totals: CurrencyTotal[] }) {
  if (totals.length === 0) return null;
  return (
    <ul className="summary-currencies">
      {totals.map((total) => (
        <li key={total.currency}>
          <span className="summary-currency-code">{total.currency}</span>
          <span>{total.transactions} transaksi</span>
          <span>Masuk {formatMinor(total.creditMinor, total.currency)}</span>
          <span>Keluar {formatMinor(total.debitMinor, total.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

function BatchSummaryPanel({ summary }: { summary: BatchSummary }) {
  return (
    <section className="batch-summary" aria-label="Ringkasan mutu hasil impor">
      {SUMMARY_BUCKETS.map(({ verdict, title, tone }) => {
        const bucket = summary[verdict];
        return (
          <article
            key={verdict}
            className={`summary-bucket summary-bucket-${tone}`}
            aria-label={`${title}: ${bucket.files} berkas`}
          >
            <header className="summary-bucket-head">
              <h3>{title}</h3>
              <span className="summary-files">{bucket.files} berkas</span>
            </header>
            {verdict === 'rejected' ? (
              <p className="summary-note">
                {bucket.files > 0
                  ? 'Tidak ada transaksi dari berkas ini yang dipakai.'
                  : 'Tidak ada berkas yang ditolak.'}
              </p>
            ) : (
              <>
                <p className="summary-note">{bucket.transactions} transaksi</p>
                <CurrencyLines totals={bucket.currencies} />
              </>
            )}
            {verdict === 'mismatch' && summary.discrepancies.length > 0 && (
              <ul className="summary-discrepancies" aria-label="Rincian selisih">
                {summary.discrepancies.map((discrepancy, index) => (
                  <li key={`${discrepancy.fileName}-${discrepancy.code}-${index}`}>
                    <strong>{discrepancy.fileName}</strong>
                    <span>Diharapkan {formatMoney(discrepancy.expected)}</span>
                    <span>Tercatat {formatMoney(discrepancy.actual)}</span>
                    {discrepancy.difference && (
                      <span>Selisih {formatSignedMoney(discrepancy.difference)}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </article>
        );
      })}
    </section>
  );
}

export interface BatchResultsProps {
  results: ImportResult[];
  busy?: boolean;
  onClear?: () => void;
}

export function BatchResults({ results, busy = false, onClear }: BatchResultsProps) {
  const summary = summarizeBatch(results);
  const summaryParts = [
    `${summary.files} berkas`,
    ...(summary.pages > 0 ? [`${summary.pages} halaman`] : []),
  ];

  return (
    <>
      <div className="results-head">
        <div>
          <p className="eyebrow">Hasil pembacaan</p>
          <h2>Mutasi dari berkas Anda</h2>
          <p className="results-count" aria-live="polite">
            {summaryParts.join(' · ')}
          </p>
        </div>
        <button type="button" className="btn-ghost" onClick={onClear}>
          <TrashIcon />
          Bersihkan hasil
        </button>
      </div>

      <BatchSummaryPanel summary={summary} />

      <div className="result-list">
        {results.map((result, index) => (
          <ResultCard key={`${index}-${result.fileName}`} result={result} />
        ))}
      </div>

      {busy && (
        <div className="reading-inline" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          Membaca berkas berikutnya…
        </div>
      )}
    </>
  );
}

export default function App() {
  const [results, setResults] = useState<ImportResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const sessionRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = async (fileList: FileList | File[] | null): Promise<void> => {
    if (!fileList) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const session = sessionRef.current + 1;
    sessionRef.current = session;
    setResults([]);
    setGlobalError(null);
    setBusy(true);

    try {
      for (const file of files) {
        const [result] = await readBatch([file]);
        if (sessionRef.current !== session) return;
        if (result) setResults((previous) => [...previous, result]);
      }
    } catch {
      if (sessionRef.current === session) {
        setGlobalError('Terjadi kendala saat membaca berkas. Coba pilih ulang berkas.');
      }
    } finally {
      if (sessionRef.current === session) setBusy(false);
    }
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    void handleFiles(files);
  };

  const openPicker = (): void => {
    if (!busy) inputRef.current?.click();
  };

  const onDragOver = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    if (!busy) setDragging(true);
  };

  const onDrop = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    void handleFiles(event.dataTransfer.files);
  };

  const clearResults = (): void => {
    sessionRef.current += 1;
    setResults([]);
    setBusy(false);
    setGlobalError(null);
    setDragging(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="page">
      <header className="topbar">
        <a className="brand" href="./" aria-label="Rekon, kembali ke awal">
          <BrandMark />
          <span className="brand-name">Rekon</span>
        </a>
        <span className="privacy-pill">
          <LockIcon />
          Diproses di browser ini
        </span>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">Pemeriksa mutasi rekening</p>
            <h1>
              Periksa mutasi rekening,
              <br />
              <em>langsung dari PDF.</em>
            </h1>
            <p className="hero-lead">
              Pilih laporan rekening BCA atau SeaBank berformat teks. Rekon menampilkan tanggal,
              keterangan, jenis mutasi, debit atau kredit, nominal presisi, dan saldo, lengkap
              dengan halaman sumbernya.
            </p>
            <ul className="hero-points">
              <li>
                <CheckIcon /> Dibaca di browser ini
              </li>
              <li>
                <CheckIcon /> Tanpa unggah
              </li>
              <li>
                <CheckIcon /> Tanpa data tersimpan
              </li>
            </ul>
          </div>

          <div className="picker">
            <input
              ref={inputRef}
              id="pdf-input"
              className="sr-only"
              type="file"
              accept=".pdf,application/pdf"
              multiple
              onChange={onInputChange}
              aria-label="Pilih berkas PDF laporan rekening"
              tabIndex={-1}
            />
            <button
              type="button"
              className={`dropzone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
              onClick={openPicker}
              onDragOver={onDragOver}
              onDragEnter={onDragOver}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              disabled={busy}
              aria-describedby="dropzone-hint"
            >
              <span className="dropzone-icon">
                {busy ? <span className="spinner" aria-hidden="true" /> : <UploadIcon />}
              </span>
              <span className="dropzone-title">
                {busy
                  ? 'Membaca berkas di browser ini…'
                  : dragging
                    ? 'Lepas PDF di sini'
                    : 'Pilih atau taruh PDF di sini'}
              </span>
              <span className="dropzone-sub">
                {busy
                  ? 'Tunggu sebentar, teks dan saldo sedang diperiksa.'
                  : 'Laporan rekening BCA atau SeaBank berformat teks, bisa beberapa berkas sekaligus'}
              </span>
              {!busy && (
                <span className="btn-primary">
                  <UploadIcon />
                  Pilih berkas PDF
                </span>
              )}
            </button>
            <p id="dropzone-hint" className="picker-hint">
              <LockIcon />
              PDF tidak pernah meninggalkan perangkat ini. Menutup atau memuat ulang halaman
              menghapus hasil.
            </p>
          </div>
        </section>

        <section className="results" aria-label="Hasil pembacaan">
          {globalError && (
            <div className="notice notice-danger" role="alert">
              <span className="notice-icon">
                <WarningIcon />
              </span>
              <div>
                <strong>Berkas belum selesai dibaca.</strong>
                <p>{globalError}</p>
              </div>
            </div>
          )}

          {busy && results.length === 0 && (
            <div className="reading-card" role="status" aria-live="polite">
              <span className="spinner" aria-hidden="true" />
              <div>
                <strong>Sedang membaca berkas…</strong>
                <span>Berkas tetap di perangkat ini.</span>
              </div>
            </div>
          )}

          {results.length > 0 && (
            <BatchResults results={results} busy={busy} onClear={clearResults} />
          )}

          {!busy && results.length === 0 && !globalError && (
            <section className="info-card" aria-label="Yang ditampilkan Rekon">
              <p className="eyebrow">Yang ditampilkan</p>
              <div className="info-grid">
                <div>
                  <h2>Mutasi terbaca</h2>
                  <p>
                    Tanggal, keterangan, jenis mutasi (transfer, pembayaran, bunga, pajak), debit
                    atau kredit, nominal presisi, dan saldo bila tersedia.
                  </p>
                </div>
                <div>
                  <h2>Sumber tiap baris</h2>
                  <p>
                    Nama berkas dan halaman asal, termasuk keterangan yang berlanjut lintas halaman.
                  </p>
                </div>
                <div>
                  <h2>Pemeriksaan saldo</h2>
                  <p>
                    Saldo awal ditambah mutasi dibandingkan dengan saldo akhir. Selisih ditandai,
                    tidak ditebak.
                  </p>
                </div>
              </div>
              <p className="info-note">
                Saat ini Rekon mengenali laporan rekening BCA dan SeaBank berformat teks. PDF
                pindai, terkunci, rusak, atau format lain akan diberi keterangan tanpa angka
                tebakan.
              </p>
            </section>
          )}
        </section>
      </main>

      <footer className="footer">
        <span className="footer-brand">Rekon</span>
        <span>
          Semua pembacaan terjadi di browser ini. Tidak ada berkas yang dikirim ke server.
        </span>
      </footer>
    </div>
  );
}
