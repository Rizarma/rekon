import {
  ArrowLeft,
  CheckCircle2,
  FileUp,
  House,
  ReceiptText,
  Search,
  Waypoints,
} from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';

export interface NotFoundViewProps {
  missingPath: string;
  onNavigate?: (href: string) => void;
  onBack?: () => void;
}

const DESTINATIONS = [
  {
    href: '/',
    title: 'Home',
    desc: 'Monthly overview, spending categories & daily cash flow',
    keywords: 'overview summary dashboard spending balance monthly',
    icon: House,
  },
  {
    href: '/cashflow',
    title: 'Cashflow',
    desc: 'Account-to-category flow map and source evidence drawer',
    keywords: 'map flow peta transfer accounts diagram',
    icon: Waypoints,
  },
  {
    href: '/transactions',
    title: 'All transactions',
    desc: 'Filter by month, currency, category, or project tag',
    keywords: 'table ledger entries category project tag',
    icon: ReceiptText,
  },
  {
    href: '/transactions?mode=sources',
    title: 'Sources & import PDF',
    desc: 'Add PDF statements, inspect rows & saved rules',
    keywords: 'reports pdf import upload bca seabank jenius gopay gojek rules',
    icon: FileUp,
  },
  {
    href: '/transactions?mode=decisions',
    title: 'Needs decision',
    desc: 'Resolve duplicates, GoPay-Gojek matches & transfers',
    keywords: 'reviews tinjauan duplicates matches pending transfer',
    icon: CheckCircle2,
  },
] as const;

/** 404 Not Found view: searchable keyboard-friendly quick-jump recovery to valid Rekon routes. */
export function NotFoundView({ missingPath, onNavigate, onBack }: NotFoundViewProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const normalized = query.trim().toLowerCase();
  const matches = normalized
    ? DESTINATIONS.filter((item) =>
        `${item.title} ${item.desc} ${item.href} ${item.keywords}`
          .toLowerCase()
          .includes(normalized),
      )
    : DESTINATIONS;

  const activeIndex = matches.length > 0 ? Math.min(selectedIndex, matches.length - 1) : -1;

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (matches.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % matches.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + matches.length) % matches.length);
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault();
      const chosen = matches[activeIndex];
      if (!chosen) return;
      if (onNavigate) {
        onNavigate(chosen.href);
      } else if (typeof window !== 'undefined') {
        window.location.assign(chosen.href);
      }
    } else if (event.key === 'Escape' && query) {
      event.preventDefault();
      setQuery('');
      setSelectedIndex(0);
    }
  };

  return (
    <div className="nf-stage">
      <section className="sy-panel nf-jump" aria-labelledby="not-found-heading">
        <div className="nf-jump__top">
          <div>
            <span className="nf-jump__status">
              <span className="nf-jump__status-dot" aria-hidden="true" />
              404 · Page not found
            </span>
            <h1 id="not-found-heading" tabIndex={-1} className="nf-jump__title">
              Jump to a valid view
            </h1>
            <p className="nf-jump__sub">
              Nothing lives at <code>{missingPath}</code>. Pick where you meant to go below.
            </p>
          </div>
          <button
            type="button"
            className="sy-btn sy-btn--ghost sy-btn--small"
            onClick={() => {
              if (onBack) {
                onBack();
              } else if (typeof window !== 'undefined' && window.history.length > 1) {
                window.history.back();
              } else if (onNavigate) {
                onNavigate('/');
              }
            }}
          >
            <ArrowLeft size={13} strokeWidth={2} aria-hidden="true" />
            Back
          </button>
        </div>

        <div className="nf-jump__search">
          <Search size={15} strokeWidth={2} className="nf-jump__search-icon" aria-hidden="true" />
          <label className="sr-only" htmlFor="nf-jump-filter">
            Filter available views
          </label>
          <input
            id="nf-jump-filter"
            type="text"
            className="nf-jump__input"
            value={query}
            placeholder="Filter views (e.g. sources, cashflow, decisions)..."
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={onInputKeyDown}
          />
          {query && (
            <button
              type="button"
              className="nf-jump__clear"
              onClick={() => {
                setQuery('');
                setSelectedIndex(0);
              }}
            >
              Clear
            </button>
          )}
        </div>

        {matches.length === 0 ? (
          <div className="nf-jump__empty">No views match &ldquo;{query.trim()}&rdquo;.</div>
        ) : (
          <ul className="nf-jump__list" role="listbox" aria-label="Available Rekon views">
            {matches.map((item, index) => {
              const Icon = item.icon;
              const selected = index === activeIndex;
              return (
                <li key={item.href} role="option" aria-selected={selected}>
                  <a
                    href={item.href}
                    className="nf-jump__item"
                    data-selected={selected ? 'true' : 'false'}
                    onMouseEnter={() => setSelectedIndex(index)}
                  >
                    <span className="nf-jump__item-left">
                      <span className="nf-jump__item-icon" aria-hidden="true">
                        <Icon size={15} strokeWidth={1.9} />
                      </span>
                      <span>
                        <span className="nf-jump__item-title">{item.title}</span>
                        <span className="nf-jump__item-desc">{item.desc}</span>
                      </span>
                    </span>
                    <span className="nf-jump__item-path">{item.href}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}

        <div className="nf-jump__foot">
          <span>Local reports in this browser are unaffected.</span>
          <span className="nf-jump__keys" aria-hidden="true">
            <span>
              <kbd className="nf-jump__kbd">↑</kbd> <kbd className="nf-jump__kbd">↓</kbd> select
            </span>
            <span>
              <kbd className="nf-jump__kbd">↵</kbd> open
            </span>
          </span>
        </div>
      </section>
    </div>
  );
}
