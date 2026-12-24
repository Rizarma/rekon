import { ChartColumn, House, ReceiptText, Waypoints } from 'lucide-react';
import type { ReactNode } from 'react';

export type AppView = 'laporan' | 'transaksi' | 'ringkasan' | 'peta';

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

export function CircleAlertIcon({ size = 13 }: { size?: number }) {
  return (
    <SvgIcon size={size} strokeWidth={2}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5M12 16.2v.3" />
    </SvgIcon>
  );
}

const NAV_ITEMS = [
  { view: 'ringkasan', href: './', label: 'Home', icon: House },
  {
    view: 'peta',
    href: 'cashflow',
    label: 'Cashflow',
    icon: Waypoints,
  },
  {
    view: 'transaksi',
    href: 'transactions',
    label: 'Transactions',
    icon: ReceiptText,
  },
  {
    view: 'laporan',
    href: 'reports',
    label: 'Reports',
    icon: ChartColumn,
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
  title: string;
  headingId: string;
  pendingReview: number;
  topTools?: ReactNode;
  children: ReactNode;
}

/** Kerangka Sinyal v2 bersama: rail desktop, bottom nav ponsel, topbar, dan footer. */
export function SinyalShell({
  view,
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
              <span className="sy-brand__word" aria-hidden="true">
                rekon<span>.</span>
              </span>
              <span className="sy-rail__word" aria-hidden="true">
                REKON
              </span>
            </div>
            <nav className="sy-rail__nav" aria-label="Primary navigation">
              {NAV_ITEMS.map(({ view: itemView, href, label, icon: Icon }) => {
                const active = itemView === view;
                const showBadge = itemView === 'transaksi' && pendingReview > 0;
                return (
                  <a
                    key={href}
                    className={`sy-rail__item${active ? ' is-active' : ''}`}
                    href={href}
                    aria-current={active ? 'page' : undefined}
                    aria-label={
                      showBadge ? `Transactions, ${pendingReview} pending decisions` : undefined
                    }
                  >
                    <Icon size={20} strokeWidth={2} aria-hidden="true" />
                    <span>{label}</span>
                    {showBadge && (
                      <span className="sy-nav-badge" aria-hidden="true">
                        {badgeText}
                      </span>
                    )}
                  </a>
                );
              })}
            </nav>
          </div>
        </aside>

        <div className="sy-main">
          <header className="sy-top">
            <div className="sy-top__lead">
              <span className="sy-top-brand">
                <Brand />
              </span>
              <div className="sy-top__copy">
                <h1 id={headingId} tabIndex={-1} className="sy-top__title">
                  {title}
                </h1>
              </div>
            </div>
            <div className="sy-top__tools">{topTools}</div>
            {view !== 'ringkasan' && <div className="sy-top__mobile-title">{title}</div>}
          </header>

          <main className="sy-content">{children}</main>

          <footer className="sy-foot">
            <span>Local data only · no upload · no telemetry</span>
          </footer>
        </div>
      </div>

      <nav className="sy-bottomnav" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ view: itemView, href, label, icon: Icon }) => {
          const active = itemView === view;
          const showBadge = itemView === 'transaksi' && pendingReview > 0;
          return (
            <a
              key={href}
              className={`sy-bottomnav__item${active ? ' is-active' : ''}`}
              href={href}
              aria-current={active ? 'page' : undefined}
              aria-label={
                showBadge ? `Transactions, ${pendingReview} pending decisions` : undefined
              }
            >
              <Icon size={19} strokeWidth={2} aria-hidden="true" />
              <span>{label}</span>
              {showBadge && (
                <span className="sy-nav-badge" aria-hidden="true">
                  {badgeText}
                </span>
              )}
            </a>
          );
        })}
      </nav>
    </div>
  );
}
