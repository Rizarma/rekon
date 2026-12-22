import type { ReactNode } from 'react';

export type AppView = 'laporan' | 'tinjauan' | 'transaksi' | 'ringkasan' | 'peta';

export function SvgIcon({
  children,
  size = 18,
  strokeWidth = 1.8,
}: {
  children: ReactNode;
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function HomeIcon({ size = 19 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M4 10.5 12 4l8 6.5V20H4z" />
      <path d="M9.5 20v-6h5v6" />
    </SvgIcon>
  );
}

function FlowIcon({ size = 19 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="18" cy="18" r="2.2" />
      <path d="M8.2 6H14a4 4 0 0 1 0 8h-4a4 4 0 0 0 0 8h5.8" />
    </SvgIcon>
  );
}

function ReceiptIcon({ size = 19 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8.5h6M9 12.5h6" />
    </SvgIcon>
  );
}

function ChartIcon({ size = 19 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M4 20V10M9.3 20V4M14.7 20v-8M20 20V7" />
    </SvgIcon>
  );
}

function InboxIcon({ size = 16 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <path d="M4 5.5h16l-1.5 14h-13z" />
      <path d="M4.5 13h4l1.5 2.5h4L15.5 13h4" />
    </SvgIcon>
  );
}

export function CircleAlertIcon({ size = 13 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5M12 16.2v.3" />
    </SvgIcon>
  );
}

const NAV_ITEMS = [
  { view: 'ringkasan', href: '#/ringkasan', label: 'Home', shortLabel: 'Home', icon: HomeIcon },
  { view: 'peta', href: '#/peta', label: 'Money flow', shortLabel: 'Flow', icon: FlowIcon },
  {
    view: 'transaksi',
    href: '#/transaksi',
    label: 'Transactions',
    shortLabel: 'Transactions',
    icon: ReceiptIcon,
  },
  {
    view: 'laporan',
    href: '#/laporan',
    label: 'Reports & data',
    shortLabel: 'Reports',
    icon: ChartIcon,
  },
] as const;

function Brand() {
  return (
    <span className="sy-brand" aria-label="Rekon">
      <span className="sy-brand__mark" aria-hidden="true">
        r
      </span>
      <span className="sy-brand__word">
        rekon<span>.</span>
      </span>
    </span>
  );
}

export interface SinyalShellProps {
  view: AppView;
  eyebrow: string;
  title: string;
  headingId: string;
  pendingReview: number;
  topTools?: ReactNode;
  children: ReactNode;
}

/** Kerangka Sinyal v2 bersama: rail desktop, bottom nav ponsel, topbar, dan footer. */
export function SinyalShell({
  view,
  eyebrow,
  title,
  headingId,
  pendingReview,
  topTools,
  children,
}: SinyalShellProps) {
  const badgeText = pendingReview > 99 ? '99+' : String(pendingReview);

  return (
    <div className="rk rk--sinyal sy-shell" data-view={view}>
      <div className="sy-app">
        <aside className="sy-rail">
          <div className="sy-rail__inner">
            <div className="sy-rail__brand" aria-label="Rekon">
              <span className="sy-brand__mark" aria-hidden="true">
                r
              </span>
              <span className="sy-rail__word">REKON</span>
            </div>
            <nav className="sy-rail__nav" aria-label="Primary navigation">
              {NAV_ITEMS.map(({ view: itemView, href, label, icon: Icon }) => {
                const active = itemView === view;
                return (
                  <a
                    key={href}
                    className={`sy-rail__item${active ? ' is-active' : ''}`}
                    href={href}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon size={20} />
                    <span>{label}</span>
                  </a>
                );
              })}
            </nav>
            <div className="sy-rail__foot">
              <span className="sy-avatar" aria-hidden="true">
                RK
              </span>
            </div>
          </div>
        </aside>

        <div className="sy-main">
          <header className="sy-top">
            <div className="sy-top__lead">
              <span className="sy-top-brand">
                <Brand />
              </span>
              <div className="sy-top__copy">
                <span className="sy-eyebrow sy-eyebrow--dim">{eyebrow}</span>
                <h1 id={headingId} tabIndex={-1} className="sy-top__title">
                  {title}
                </h1>
              </div>
            </div>
            <div className="sy-top__tools">
              {topTools}
              <a
                className="sy-inbox-btn"
                href="#/tinjauan"
                aria-label={pendingReview > 0 ? `Reviews, ${pendingReview} pending` : 'Reviews'}
              >
                <InboxIcon />
                <span>Reviews</span>
                <span
                  className={`sy-count${pendingReview === 0 ? ' is-zero' : ''}`}
                  aria-hidden="true"
                >
                  {badgeText}
                </span>
              </a>
            </div>
            {view !== 'ringkasan' && <div className="sy-top__mobile-title">{title}</div>}
          </header>

          <main className="sy-content">{children}</main>

          <footer className="sy-foot">
            <span>REKON / LOCAL DATA ONLY</span>
            <span>NO UPLOAD · NO TELEMETRY</span>
          </footer>
        </div>
      </div>

      <nav className="sy-bottomnav" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ view: itemView, href, shortLabel, icon: Icon }) => {
          const active = itemView === view;
          return (
            <a
              key={href}
              className={`sy-bottomnav__item${active ? ' is-active' : ''}`}
              href={href}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={19} />
              <span>{shortLabel}</span>
            </a>
          );
        })}
      </nav>
    </div>
  );
}
