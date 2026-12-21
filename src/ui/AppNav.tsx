export type AppView = 'laporan' | 'tinjauan' | 'transaksi' | 'ringkasan' | 'peta';

export interface AppNavProps {
  view: AppView;
  pendingReview: number;
}

/** Navigasi tab Wave 2: lima tujuan final sesuai urutan UX. */
export function AppNav({ view, pendingReview }: AppNavProps) {
  const badgeText = pendingReview > 99 ? '99+' : String(pendingReview);
  return (
    <nav className="app-nav" aria-label="Navigasi utama">
      <a
        className={`nav-tab${view === 'ringkasan' ? ' is-active' : ''}`}
        href="#/ringkasan"
        aria-current={view === 'ringkasan' ? 'page' : undefined}
      >
        Ringkasan bulanan
      </a>
      <a
        className={`nav-tab${view === 'peta' ? ' is-active' : ''}`}
        href="#/peta"
        aria-current={view === 'peta' ? 'page' : undefined}
      >
        Peta aliran dana
      </a>
      <a
        className={`nav-tab${view === 'tinjauan' ? ' is-active' : ''}`}
        href="#/tinjauan"
        aria-current={view === 'tinjauan' ? 'page' : undefined}
        aria-label={pendingReview > 0 ? `Tinjauan, ${pendingReview} perlu ditinjau` : 'Tinjauan'}
      >
        Tinjauan{' '}
        <span className={`nav-badge${pendingReview === 0 ? ' is-empty' : ''}`} aria-hidden="true">
          {badgeText}
        </span>
      </a>
      <a
        className={`nav-tab${view === 'transaksi' ? ' is-active' : ''}`}
        href="#/transaksi"
        aria-current={view === 'transaksi' ? 'page' : undefined}
      >
        Transaksi
      </a>
      <a
        className={`nav-tab${view === 'laporan' ? ' is-active' : ''}`}
        href="#/laporan"
        aria-current={view === 'laporan' ? 'page' : undefined}
      >
        Laporan &amp; data
      </a>
    </nav>
  );
}
