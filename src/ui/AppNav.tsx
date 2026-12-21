export type AppView = 'laporan' | 'tinjauan';

export interface AppNavProps {
  view: AppView;
  pendingReview: number;
}

/** Navigasi tab Wave 2: hanya tujuan yang view-nya sudah siap pada tahap ini. */
export function AppNav({ view, pendingReview }: AppNavProps) {
  const badgeText = pendingReview > 99 ? '99+' : String(pendingReview);
  return (
    <nav className="app-nav" aria-label="Navigasi utama">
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
        className={`nav-tab${view === 'laporan' ? ' is-active' : ''}`}
        href="#/laporan"
        aria-current={view === 'laporan' ? 'page' : undefined}
      >
        Laporan &amp; data
      </a>
    </nav>
  );
}
