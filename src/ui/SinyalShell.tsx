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
] as const;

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
  hidePageHead?: boolean;
  children: ReactNode;
}

/** Kerangka Sinyal v2 bersama: floating dock navbar desktop dan bottom nav ponsel. */
export function SinyalShell({
  view,
  title,
  headingId,
  pendingReview,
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
                const showBadge = itemView === 'transaksi' && pendingReview > 0;
                return (
                  <a
                    key={href}
                    ref={(el) => {
                      itemRefs.current[itemView] = el;
                    }}
                    className={`sy-dock__item${active ? ' is-active' : ''}`}
                    href={navHref(href)}
                    aria-current={active ? 'page' : undefined}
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
          const showBadge = itemView === 'transaksi' && pendingReview > 0;
          return (
            <a
              key={href}
              className={`sy-bottomnav__item${active ? ' is-active' : ''}`}
              href={navHref(href)}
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
