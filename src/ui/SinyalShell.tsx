import { House, ReceiptText, Waypoints } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

export type AppView = 'transaksi' | 'ringkasan' | 'peta' | 'not-found';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

let lastDockPill: { left: number; width: number } | null = null;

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
    view: 'transaksi',
    href: 'transactions',
    label: 'Transactions',
    icon: ReceiptText,
  },
  {
    view: 'peta',
    href: 'cashflow',
    label: 'Cashflow',
    icon: Waypoints,
  },
] as const;

function GitHubIcon({ size = 17 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.39-5.25 5.68.41.35.78 1.05.78 2.12 0 1.53-.01 2.76-.01 3.14 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"
      />
    </svg>
  );
}

function Brand({ rootRelative = false }: { rootRelative?: boolean }) {
  return (
    <a href={rootRelative ? '/' : './'} className="sy-brand" aria-label="Rekon">
      <span className="sy-brand__mark" aria-hidden="true">
        r
      </span>
      <span className="sy-brand__word" aria-hidden="true">
        rekon<span>.</span>
      </span>
    </a>
  );
}

export interface SinyalShellProps {
  view: AppView;
  title: string;
  headingId: string;
  pendingReview: number;
  /** Disables destinations that need imported sources (Cashflow) until reports exist. */
  hasReports?: boolean;
  hidePageHead?: boolean;
  children: ReactNode;
}

/** Kerangka Sinyal v2 bersama: floating dock navbar desktop dan bottom nav ponsel. */
export function SinyalShell({
  view,
  title,
  headingId,
  pendingReview,
  hasReports = true,
  hidePageHead = false,
  children,
}: SinyalShellProps) {
  const badgeText = pendingReview > 99 ? '99+' : String(pendingReview);
  const rootRelative = view === 'not-found';
  const navHref = (href: string): string => {
    if (!rootRelative) return href;
    return href === './' ? '/' : `/${href}`;
  };
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef<Record<string, HTMLAnchorElement | null>>({});

  useIsomorphicLayoutEffect(() => {
    const navEl = navRef.current;
    const pillEl = pillRef.current;
    if (!navEl || !pillEl) return;
    const activeEl = itemRefs.current[view];
    if (!activeEl) {
      navEl.removeAttribute('data-measured');
      pillEl.style.width = '0px';
      lastDockPill = null;
      return;
    }

    const width = activeEl.offsetWidth;
    const left = activeEl.offsetLeft;
    if (width === 0) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const shouldAnimateAcrossMount =
      !navEl.hasAttribute('data-ready') &&
      !reducedMotion &&
      lastDockPill !== null &&
      (lastDockPill.left !== left || lastDockPill.width !== width);

    if (shouldAnimateAcrossMount && lastDockPill) {
      pillEl.style.width = `${lastDockPill.width}px`;
      pillEl.style.transform = `translateX(${lastDockPill.left}px)`;
      navEl.setAttribute('data-measured', '');
      pillEl.getBoundingClientRect();
      navEl.setAttribute('data-ready', '');
      pillEl.style.width = `${width}px`;
      pillEl.style.transform = `translateX(${left}px)`;
    } else {
      pillEl.style.width = `${width}px`;
      pillEl.style.transform = `translateX(${left}px)`;
      navEl.setAttribute('data-measured', '');
    }

    lastDockPill = { left, width };
  }, [view, pendingReview]);

  useEffect(() => {
    const updatePill = () => {
      const navEl = navRef.current;
      const pillEl = pillRef.current;
      const activeEl = itemRefs.current[view];
      if (!navEl || !pillEl || !activeEl) return;
      const width = activeEl.offsetWidth;
      const left = activeEl.offsetLeft;
      if (width === 0) return;
      pillEl.style.width = `${width}px`;
      pillEl.style.transform = `translateX(${left}px)`;
      navEl.setAttribute('data-measured', '');
      lastDockPill = { left, width };
    };

    window.addEventListener('resize', updatePill);
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        navRef.current?.setAttribute('data-ready', '');
      });
    });
    return () => {
      window.removeEventListener('resize', updatePill);
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [view]);

  return (
    <div className="rk rk--sinyal sy-shell" data-view={view}>
      <div className="sy-app">
        <header className="sy-top">
          <div className="sy-top__inner">
            <div className="sy-top__lead">
              <Brand rootRelative={rootRelative} />
            </div>

            <nav ref={navRef} className="sy-dock-nav" aria-label="Primary navigation">
              <span ref={pillRef} className="sy-dock-pill" aria-hidden="true" />
              {NAV_ITEMS.map(({ view: itemView, href, label, icon: Icon }) => {
                const active = itemView === view;
                const disabled = itemView === 'peta' && !hasReports;
                const showBadge = itemView === 'transaksi' && pendingReview > 0;
                return (
                  <a
                    key={href}
                    ref={(el) => {
                      itemRefs.current[itemView] = el;
                    }}
                    className={`sy-dock__item${active ? ' is-active' : ''}${
                      disabled ? ' is-disabled' : ''
                    }`}
                    {...(disabled ? {} : { href: navHref(href) })}
                    aria-current={active ? 'page' : undefined}
                    aria-disabled={disabled ? true : undefined}
                    tabIndex={disabled ? -1 : undefined}
                    aria-label={
                      showBadge ? `Transactions, ${pendingReview} pending decisions` : undefined
                    }
                  >
                    <Icon size={15} strokeWidth={2} aria-hidden="true" />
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

            <a
              className="sy-top__repo"
              href="https://github.com/Rizarma/rekon"
              target="_blank"
              rel="noreferrer"
              aria-label="View Rekon on GitHub"
              title="View Rekon on GitHub"
            >
              <GitHubIcon size={17} />
            </a>
          </div>
        </header>

        <div className="sy-main">
          <main className="sy-content">
            {!hidePageHead && (
              <div className="sy-page-head">
                <h1 id={headingId} tabIndex={-1} className="sy-top__title">
                  {title}
                </h1>
              </div>
            )}
            {children}
          </main>
        </div>
      </div>

      <nav className="sy-bottomnav" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ view: itemView, href, label, icon: Icon }) => {
          const active = itemView === view;
          const disabled = itemView === 'peta' && !hasReports;
          const showBadge = itemView === 'transaksi' && pendingReview > 0;
          return (
            <a
              key={href}
              className={`sy-bottomnav__item${active ? ' is-active' : ''}${
                disabled ? ' is-disabled' : ''
              }`}
              {...(disabled ? {} : { href: navHref(href) })}
              aria-current={active ? 'page' : undefined}
              aria-disabled={disabled ? true : undefined}
              tabIndex={disabled ? -1 : undefined}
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
