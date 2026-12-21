import type { MonthlyProvisionalReason, MonthlySummaryVM } from '../analysis/monthly';
import type { StorageStatus } from '../Data';
import { WarningIcon } from '../icons';
import { formatMinor } from '../model';
import { FilterBar } from '../ui/FilterBar';
import type { FilterOptions, FilterState } from '../ui/filters';
import { formatMonthLabel } from '../ui/format';

export type RingkasanTransactionKind =
  | 'semua'
  | 'pengeluaran'
  | 'pemasukan'
  | 'transfer-internal'
  | 'bunga-biaya'
  | 'dana-belum-terlacak';

export interface RingkasanViewProps {
  hasReports: boolean;
  summary: MonthlySummaryVM;
  filters: FilterState;
  filterOptions: FilterOptions;
  locked?: boolean;
  storageStatus?: StorageStatus;
  error?: string | null;
  onFiltersChange: (next: FilterState) => void;
  onClearProjectFilter: () => void;
  onRetry?: () => void;
  onTransactionLink?: (kind: RingkasanTransactionKind) => void;
}

function signedMinor(minor: bigint, currency: string): string {
  return minor > 0n ? `+${formatMinor(minor, currency)}` : formatMinor(minor, currency);
}

function reportFilesSummary(files: readonly string[]): string {
  if (files.length <= 3) return files.join(', ');
  return `${files.slice(0, 3).join(', ')} +${files.length - 3} berkas lain`;
}

function bannerActions(reasons: readonly MonthlyProvisionalReason[]): {
  addReport: boolean;
  viewSource: boolean;
  review: boolean;
} {
  return {
    addReport: reasons.some((reason) => reason.action === 'tambah-laporan'),
    viewSource: reasons.some((reason) => reason.action === 'lihat-laporan'),
    review: reasons.some((reason) => reason.action === 'buka-tinjauan'),
  };
}

/** Rute Ringkasan bulanan: lima blok angka, filter bersama, dan banner Hasil sementara. */
export function RingkasanView({
  hasReports,
  summary,
  filters,
  filterOptions,
  locked = false,
  storageStatus = 'ready',
  error = null,
  onFiltersChange,
  onClearProjectFilter,
  onRetry,
  onTransactionLink,
}: RingkasanViewProps) {
  const projectActive = filters.project !== 'semua';
  const projectLabel = filters.project === 'tanpa' ? 'Tanpa penanda proyek' : filters.project;
  const monthName = summary.month ? formatMonthLabel(summary.month) : null;
  const currency = summary.currency;
  const storageLoading = storageStatus === 'loading';
  const storageUnavailable = storageStatus === 'unavailable';
  const actions = bannerActions(summary.provisionalReasons);
  const projectEmpty =
    projectActive && summary.hasMonthCurrencyData && summary.expense.transactionCount === 0;

  const transactionLink = (kind: RingkasanTransactionKind, label = 'Lihat transaksi') => (
    <a className="card-link" href="#/transaksi" onClick={() => onTransactionLink?.(kind)}>
      {label}
    </a>
  );

  return (
    <section className="ringkasan-view" aria-labelledby="ringkasan-heading">
      <header className="view-head">
        <p className="eyebrow">RINGKASAN BULANAN</p>
        <h1 id="ringkasan-heading" tabIndex={-1}>
          Ringkasan bulanan
        </h1>
        <p className="view-lead">
          Pemasukan, Pengeluaran, Arus kas, dan Dana belum terlacak pada bulan ini.
        </p>
      </header>

      {storageLoading ? (
        <>
          <FilterBar
            filters={filters}
            options={filterOptions}
            disabled
            onChange={onFiltersChange}
            onClearProject={onClearProjectFilter}
          />
          <div className="storage-loading-card" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>Memuat laporan tersimpan...</span>
          </div>
        </>
      ) : !hasReports ? (
        <div className="empty-state">
          <h2>Belum ada laporan untuk diringkas</h2>
          <p>
            Impor laporan keuangan lebih dulu agar Rekon bisa menghitung Pengeluaran dan Arus kas.
          </p>
          <a className="btn-primary empty-action" href="#/laporan">
            Tambah laporan
          </a>
        </div>
      ) : (
        <>
          <FilterBar
            filters={filters}
            options={filterOptions}
            disabled={locked}
            onChange={onFiltersChange}
            onClearProject={onClearProjectFilter}
          />
          <p className="currency-note">
            Ringkasan menampilkan mata uang yang dipilih. Untuk kartu, Rekon memakai nominal yang
            dibukukan bank.
          </p>

          {storageUnavailable && (
            <div className="notice notice-warning" role="status">
              <div>
                <strong>Penyimpanan browser tidak tersedia.</strong>
                <p>Perubahan hanya bertahan sampai halaman ditutup.</p>
              </div>
            </div>
          )}

          {error && (
            <div className="notice notice-danger" role="alert">
              <span className="notice-icon">
                <WarningIcon />
              </span>
              <div>
                <strong>Ringkasan bulanan belum bisa dihitung.</strong>
                <p>Data tersimpan tidak berubah.</p>
                {onRetry && (
                  <button type="button" className="btn-ghost" onClick={onRetry}>
                    Coba lagi
                  </button>
                )}
              </div>
            </div>
          )}

          {!error && summary.provisionalReasons.length > 0 && (
            <div className="status-banner" role="status">
              <span className="status-banner-icon" aria-hidden="true">
                <WarningIcon />
              </span>
              <div className="status-banner-body">
                <h2>Hasil sementara</h2>
                <ul className="status-banner-list">
                  {summary.provisionalReasons.map((reason, index) => (
                    <li key={`${reason.kind}-${index}`}>
                      <p>{reason.message}</p>
                      {reason.reportFiles && reason.reportFiles.length > 0 && (
                        <p className="status-banner-files">
                          Berkas terdampak: {reportFilesSummary(reason.reportFiles)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
                {(actions.addReport || actions.viewSource || actions.review) && (
                  <div className="status-banner-actions">
                    {actions.addReport && (
                      <a className="btn-ghost" href="#/laporan">
                        Tambah laporan
                      </a>
                    )}
                    {actions.viewSource && (
                      <a className="btn-ghost" href="#/laporan">
                        Lihat laporan sumber
                      </a>
                    )}
                    {actions.review && (
                      <a className="btn-ghost" href="#/tinjauan">
                        Buka Tinjauan
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {error ? null : !summary.hasMonthCurrencyData ? (
            <div className="empty-state empty-state-compact">
              <h2>Belum ada data untuk ditampilkan</h2>
              <p>
                Tidak ada transaksi {currency} {monthName ? `pada ${monthName}` : 'untuk diringkas'}
                .
              </p>
              <div className="empty-actions">
                {filterOptions.months.length > 0 && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => document.getElementById('filter-month')?.focus()}
                  >
                    Pilih bulan lain
                  </button>
                )}
                {filterOptions.currencies.length > 1 && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => document.getElementById('filter-currency')?.focus()}
                  >
                    Lihat mata uang lain
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="ringkasan-grid">
                <article
                  className="summary-card summary-card--expense"
                  aria-labelledby="ringkasan-expense-title"
                >
                  <div className="summary-card-head">
                    <h2 id="ringkasan-expense-title">Pengeluaran</h2>
                    {projectActive && (
                      <span className="project-chip">Penanda proyek: {projectLabel}</span>
                    )}
                  </div>
                  <p className="summary-card-sub">
                    Belanja dihitung menurut Tanggal belanja. Langganan tahunan dicatat penuh pada
                    bulan pembelian.
                  </p>
                  {projectEmpty ? (
                    <div className="summary-empty">
                      <p>
                        Tidak ada Pengeluaran untuk Penanda proyek &quot;{projectLabel}&quot; di
                        bulan ini.
                      </p>
                      <button type="button" className="btn-ghost" onClick={onClearProjectFilter}>
                        Hapus filter Penanda proyek
                      </button>
                    </div>
                  ) : (
                    <>
                      <p className="summary-amount">
                        {formatMinor(summary.expense.totalMinor, currency)}
                      </p>
                      <p className="summary-meta">{summary.expense.transactionCount} transaksi</p>
                      {summary.expense.interestFeeIncludedMinor > 0n && (
                        <p className="summary-meta">
                          termasuk Bunga &amp; biaya{' '}
                          {formatMinor(summary.expense.interestFeeIncludedMinor, currency)}
                        </p>
                      )}
                      <h3 className="summary-subhead">Pengeluaran per kategori</h3>
                      {summary.expense.categories.length === 0 ? (
                        <p className="missing">
                          Belum ada Pengeluaran per Kategori pada bulan ini.
                        </p>
                      ) : (
                        <ul className="category-bars">
                          {summary.expense.categories.map((row) => (
                            <li key={row.categoryId} className="category-bar-row">
                              <span className="category-bar-name">{row.categoryName}</span>
                              <span className="category-bar-track" aria-hidden="true">
                                <span
                                  className="category-bar-fill"
                                  style={{ width: `${Math.max(2, row.barWidth)}%` }}
                                />
                              </span>
                              <span className="category-bar-amount">
                                {formatMinor(row.amountMinor, currency)}
                              </span>
                              <span className="category-bar-percent">{row.percentage}%</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                  {transactionLink('pengeluaran')}
                </article>

                <article
                  className="summary-card summary-card--income"
                  aria-labelledby="ringkasan-income-title"
                >
                  <div className="summary-card-head">
                    <h2 id="ringkasan-income-title">Pemasukan</h2>
                    {projectActive && (
                      <span className="unaffected-note">
                        Tidak terpengaruh filter Penanda proyek
                      </span>
                    )}
                  </div>
                  <p className="summary-card-sub">
                    Pemasukan dari luar rekening dan dompet milik sendiri.
                  </p>
                  <p className="summary-amount">
                    {formatMinor(summary.income.totalMinor, currency)}
                  </p>
                  <p className="summary-meta">{summary.income.transactionCount} transaksi</p>
                  {transactionLink('pemasukan')}
                </article>

                <article
                  className="summary-card summary-card--cashflow"
                  aria-labelledby="ringkasan-cashflow-title"
                >
                  <div className="summary-card-head">
                    <h2 id="ringkasan-cashflow-title">Arus kas</h2>
                    {projectActive && (
                      <span className="unaffected-note">
                        Tidak terpengaruh filter Penanda proyek
                      </span>
                    )}
                  </div>
                  <p className="summary-card-sub">
                    Uang masuk dan keluar menurut tanggal perpindahannya. Pelunasan pokok kartu
                    mengurangi kas dan utang tanpa menambah Pengeluaran.
                  </p>
                  <h3 className="summary-subhead">Arus kas gabungan</h3>
                  <p className="cashflow-combined">
                    Gabungan: masuk {formatMinor(summary.cashFlow.combined.inflowMinor, currency)} ·{' '}
                    keluar {formatMinor(summary.cashFlow.combined.outflowMinor, currency)} · bersih{' '}
                    {signedMinor(summary.cashFlow.combined.netMinor, currency)}
                  </p>
                  <p className="cashflow-note">
                    Transfer internal tidak dihitung sebagai uang masuk atau keluar di Arus kas
                    gabungan.
                  </p>
                  <h3 className="summary-subhead">Arus kas per rekening</h3>
                  {summary.cashFlow.accounts.length === 0 ? (
                    <p className="missing">Belum ada perpindahan kas pada bulan ini.</p>
                  ) : (
                    <div className="cashflow-table-wrap">
                      <table className="cashflow-table">
                        <thead>
                          <tr>
                            <th scope="col">Rekening / dompet</th>
                            <th scope="col" className="num">
                              Uang masuk
                            </th>
                            <th scope="col" className="num">
                              Uang keluar
                            </th>
                            <th scope="col" className="num">
                              Bersih
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {summary.cashFlow.accounts.map((account) => (
                            <tr key={account.accountKey}>
                              <th scope="row">
                                {account.label}
                                {account.isCard && <span className="card-chip">Kartu kredit</span>}
                              </th>
                              <td className="num nominal-credit" data-label="Uang masuk">
                                {formatMinor(account.inflowMinor, currency)}
                              </td>
                              <td className="num nominal-debit" data-label="Uang keluar">
                                {formatMinor(account.outflowMinor, currency)}
                              </td>
                              <td className="num" data-label="Bersih">
                                {signedMinor(account.netMinor, currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {summary.cashFlow.principalRepaymentMinor > 0n && (
                    <p className="cashflow-principal">
                      Termasuk pelunasan pokok kartu{' '}
                      {formatMinor(summary.cashFlow.principalRepaymentMinor, currency)}: mengurangi
                      kas dan utang, bukan Pengeluaran.
                    </p>
                  )}
                  {transactionLink('semua')}
                </article>

                <article
                  className="summary-card summary-card--interest"
                  aria-labelledby="ringkasan-interest-title"
                >
                  <div className="summary-card-head">
                    <h2 id="ringkasan-interest-title">Bunga &amp; biaya</h2>
                    {projectActive && (
                      <span className="unaffected-note">
                        Tidak terpengaruh filter Penanda proyek
                      </span>
                    )}
                  </div>
                  <p className="summary-card-sub">
                    Bunga dan biaya yang tercatat, termasuk biaya admin transfer.
                  </p>
                  {summary.interestFee.rows.length === 0 ? (
                    <p className="missing">Tidak ada Bunga &amp; biaya pada bulan ini.</p>
                  ) : (
                    <dl className="interest-list">
                      {summary.interestFee.rows.map((row) => (
                        <div key={row.kind} className="interest-row">
                          <dt>{row.label}</dt>
                          <dd
                            className={row.direction === 'in' ? 'nominal-credit' : 'nominal-debit'}
                          >
                            {row.direction === 'in'
                              ? `+${formatMinor(row.amountMinor, currency)}`
                              : formatMinor(row.amountMinor, currency)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <p className="summary-footnote">
                    Yang keluar sudah termasuk dalam Pengeluaran; yang masuk menambah kas.
                  </p>
                  {transactionLink('bunga-biaya')}
                </article>

                <article
                  className="summary-card summary-card--untracked"
                  aria-labelledby="ringkasan-untracked-title"
                >
                  <div className="summary-card-head">
                    <h2 id="ringkasan-untracked-title">Dana belum terlacak</h2>
                    {projectActive && (
                      <span className="unaffected-note">
                        Tidak terpengaruh filter Penanda proyek
                      </span>
                    )}
                  </div>
                  <p className="summary-card-sub">
                    Tarik tunai dan dana ke dompet sendiri yang belum punya rincian pemakaian.
                  </p>
                  <p className="summary-amount">
                    {formatMinor(summary.untracked.totalMinor, currency)}
                  </p>
                  <p className="summary-meta">{summary.untracked.transactionCount} transaksi</p>
                  {summary.untracked.accounts.length > 0 && (
                    <ul className="untracked-accounts">
                      {summary.untracked.accounts.slice(0, 3).map((account) => (
                        <li key={account.label}>
                          <span>{account.label}</span>
                          <span className="untracked-amount">
                            {formatMinor(account.amountMinor, currency)} · {account.count} transaksi
                          </span>
                        </li>
                      ))}
                      {summary.untracked.accounts.length > 3 && (
                        <li>+{summary.untracked.accounts.length - 3} lainnya</li>
                      )}
                    </ul>
                  )}
                  <p className="summary-footnote">
                    Dana ditarik tunai atau dipindahkan ke dompet sendiri. Rincian pemakaiannya
                    belum tersedia, jadi dana ini belum dihitung sebagai Pengeluaran.
                  </p>
                  {transactionLink('dana-belum-terlacak')}
                </article>
              </div>

              <footer className="ringkasan-coverage">
                <div>
                  <h2>Cakupan laporan</h2>
                  <p>
                    {summary.coverage.pendingReviewCount > 0
                      ? `Dihitung dari ${summary.coverage.reportCount} laporan · ${summary.coverage.pendingReviewCount} perlu ditinjau`
                      : `Dihitung dari ${summary.coverage.reportCount} laporan · tidak ada yang perlu ditinjau`}
                  </p>
                </div>
                {summary.coverage.pendingReviewCount > 0 ? (
                  <a className="btn-ghost" href="#/tinjauan">
                    Buka Tinjauan
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled
                    title="Tidak ada yang perlu ditinjau."
                  >
                    Buka Tinjauan
                  </button>
                )}
              </footer>
            </>
          )}
        </>
      )}
    </section>
  );
}
