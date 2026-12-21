import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';

import { readBatch } from './import';
import {
  formatMoney,
  formatSignedMoney,
  formatUnsignedMoney,
  type ImportResult,
  type ImportStatus,
  type Row,
  type Statement,
  type Warning,
} from './model';

type StatusTone = 'ok' | 'warning' | 'danger' | 'muted';

const STATUS_META: Record<ImportStatus, { label: string; tone: StatusTone }> = {
  ok: { label: 'Selesai', tone: 'ok' },
  warning: { label: 'Perlu ditinjau', tone: 'warning' },
  locked: { label: 'Terkunci', tone: 'danger' },
  scan: { label: 'Tanpa teks', tone: 'muted' },
  invalid: { label: 'Tidak terbaca', tone: 'danger' },
  unknown: { label: 'Format tak dikenal', tone: 'muted' },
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
  return variant;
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

function metaLine(result: ImportResult): string {
  const parts: string[] = [];
  const statement = result.statements[0];
  if (statement) {
    parts.push(`${statement.provider} · ${variantLabel(statement.variant)}`);
  }
  const transactions = countTransactions(result);
  if (transactions > 0) parts.push(`${transactions} transaksi`);
  if (result.pageCount !== undefined) parts.push(`${result.pageCount} halaman`);
  if (parts.length === 0) parts.push('Tidak ada transaksi terbaca');
  return parts.join(' · ');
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

function StatusBadge({ status }: { status: ImportStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className={`status-badge status-${meta.tone}`}>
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
              <td className="cell-desc">{row.description || 'Tanpa keterangan'}</td>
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
  const meta = STATUS_META[result.status];
  const statementsWithRows = result.statements.filter((statement) => statement.rows.length > 0);
  const validation = validationSummary(result.warnings);

  return (
    <article className="result-card" aria-label={`Hasil untuk ${result.fileName}`}>
      <header className="result-head">
        <span className="file-mark" aria-hidden="true">
          <FileIcon />
        </span>
        <div className="file-info">
          <h3>{result.fileName}</h3>
          <p className="file-meta">{metaLine(result)}</p>
        </div>
        <StatusBadge status={result.status} />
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
            role={result.status === 'locked' || result.status === 'invalid' ? 'alert' : 'status'}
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

  const totalTransactions = results.reduce((sum, result) => sum + countTransactions(result), 0);
  const totalPages = results.reduce((sum, result) => sum + (result.pageCount ?? 0), 0);
  const summaryParts = [
    `${results.length} berkas`,
    `${totalTransactions} transaksi`,
    ...(totalPages > 0 ? [`${totalPages} halaman`] : []),
  ];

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
              Pilih laporan rekening BCA berformat teks. Rekon menampilkan tanggal, keterangan,
              debit atau kredit, nominal presisi, dan saldo, lengkap dengan halaman sumbernya.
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
                  : 'Laporan rekening BCA berformat teks, bisa beberapa berkas sekaligus'}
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
            <>
              <div className="results-head">
                <div>
                  <p className="eyebrow">Hasil pembacaan</p>
                  <h2>Mutasi dari berkas Anda</h2>
                  <p className="results-count" aria-live="polite">
                    {summaryParts.join(' · ')}
                  </p>
                </div>
                <button type="button" className="btn-ghost" onClick={clearResults}>
                  <TrashIcon />
                  Bersihkan hasil
                </button>
              </div>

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
          )}

          {!busy && results.length === 0 && !globalError && (
            <section className="info-card" aria-label="Yang ditampilkan Rekon">
              <p className="eyebrow">Yang ditampilkan</p>
              <div className="info-grid">
                <div>
                  <h2>Mutasi terbaca</h2>
                  <p>
                    Tanggal, keterangan, debit atau kredit, nominal presisi, dan saldo bila
                    tersedia.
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
                Saat ini Rekon mengenali laporan rekening BCA berformat teks. PDF pindai, terkunci,
                rusak, atau format lain akan diberi keterangan tanpa angka tebakan.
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
