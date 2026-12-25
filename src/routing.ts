import type { AppView } from './ui/SinyalShell';
import type { TxMode } from './views/TransaksiView';

export type SourceFocus = 'estimates' | 'rules';

export type AppLocation = {
  view: AppView;
  txMode: TxMode;
  txModeExplicit: boolean;
  focusTransfers: boolean;
  focusSources: SourceFocus | null;
  notFoundPath: string | null;
};

export const TX_TABLE_HREF = 'transactions';
export const TX_DECISION_HREF = 'transactions?mode=decisions';
export const TX_SOURCES_HREF = 'transactions?mode=sources';
export const TX_TRANSFER_HREF = 'transactions?mode=decisions&focus=transfers';

const PATH_VIEWS: Record<string, AppView> = {
  cashflow: 'peta',
  transactions: 'transaksi',
};

interface LegacyTarget {
  view: AppView;
  href: string;
  txMode: TxMode;
  txModeExplicit: boolean;
}

const LEGACY_PATH_TARGETS: Record<string, LegacyTarget> = {
  'money-flow': { view: 'peta', href: 'cashflow', txMode: 'table', txModeExplicit: false },
  ringkasan: { view: 'ringkasan', href: './', txMode: 'table', txModeExplicit: false },
  peta: { view: 'peta', href: 'cashflow', txMode: 'table', txModeExplicit: false },
  transaksi: { view: 'transaksi', href: TX_TABLE_HREF, txMode: 'table', txModeExplicit: false },
  laporan: {
    view: 'transaksi',
    href: TX_SOURCES_HREF,
    txMode: 'sources',
    txModeExplicit: true,
  },
  reports: {
    view: 'transaksi',
    href: TX_SOURCES_HREF,
    txMode: 'sources',
    txModeExplicit: true,
  },
};

const LEGACY_HASH_TARGETS: Record<string, LegacyTarget> = {
  ...LEGACY_PATH_TARGETS,
  cashflow: { view: 'peta', href: 'cashflow', txMode: 'table', txModeExplicit: false },
  transactions: {
    view: 'transaksi',
    href: TX_TABLE_HREF,
    txMode: 'table',
    txModeExplicit: false,
  },
};

const REVIEW_SEGMENTS = new Set(['reviews', 'tinjauan']);

function targetLocation(target: LegacyTarget): AppLocation {
  return {
    view: target.view,
    txMode: target.txMode,
    txModeExplicit: target.txModeExplicit,
    focusTransfers: false,
    focusSources: null,
    notFoundPath: null,
  };
}

function transactionsLocation(params: URLSearchParams): AppLocation {
  const modeParam = params.get('mode');
  const txMode: TxMode =
    modeParam === 'decisions' ? 'decisions' : modeParam === 'sources' ? 'sources' : 'table';
  const txModeExplicit =
    modeParam === 'decisions' || modeParam === 'sources' || modeParam === 'table';
  const focus = params.get('focus');
  const focusTransfers = txMode === 'decisions' && focus === 'transfers';
  const focusSources: SourceFocus | null =
    txMode === 'sources' && (focus === 'estimates' || focus === 'rules') ? focus : null;
  return {
    view: 'transaksi',
    txMode,
    txModeExplicit,
    focusTransfers,
    focusSources,
    notFoundPath: null,
  };
}

export function resolveLegacyHashTarget(
  hash: string,
): { location: AppLocation; href: string } | null {
  if (!hash.startsWith('#/')) return null;
  const route = hash.slice(2).split(/[?/]/, 1)[0] ?? '';
  if (REVIEW_SEGMENTS.has(route)) {
    return {
      location: {
        view: 'transaksi',
        txMode: 'decisions',
        txModeExplicit: true,
        focusTransfers: false,
        focusSources: null,
        notFoundPath: null,
      },
      href: TX_DECISION_HREF,
    };
  }
  const target = LEGACY_HASH_TARGETS[route];
  if (!target) return null;
  return { location: targetLocation(target), href: target.href };
}

export function resolvePathLocation(
  pathname: string,
  search: string,
): { location: AppLocation; hrefToReplace: string | null } {
  const trimmed = pathname.replace(/\/+$/, '');
  const segments = trimmed.split('/').filter(Boolean);
  const lastSegment = segments[segments.length - 1] ?? '';

  if (segments.length === 0 || lastSegment === 'index.html') {
    return {
      location: {
        view: 'ringkasan',
        txMode: 'table',
        txModeExplicit: false,
        focusTransfers: false,
        focusSources: null,
        notFoundPath: null,
      },
      hrefToReplace: null,
    };
  }

  if (segments.length === 1) {
    const segment = segments[0] ?? '';
    const params = new URLSearchParams(search);
    if (REVIEW_SEGMENTS.has(segment)) {
      return {
        location: {
          view: 'transaksi',
          txMode: 'decisions',
          txModeExplicit: true,
          focusTransfers: false,
          focusSources: null,
          notFoundPath: null,
        },
        hrefToReplace: TX_DECISION_HREF,
      };
    }
    const legacy = LEGACY_PATH_TARGETS[segment];
    if (legacy) {
      return { location: targetLocation(legacy), hrefToReplace: legacy.href };
    }
    const view = PATH_VIEWS[segment];
    if (view === 'transaksi') {
      return { location: transactionsLocation(params), hrefToReplace: null };
    }
    if (view) {
      return {
        location: {
          view,
          txMode: 'table',
          txModeExplicit: false,
          focusTransfers: false,
          focusSources: null,
          notFoundPath: null,
        },
        hrefToReplace: null,
      };
    }
  }

  return {
    location: {
      view: 'not-found',
      txMode: 'table',
      txModeExplicit: false,
      focusTransfers: false,
      focusSources: null,
      notFoundPath: pathname || '/',
    },
    hrefToReplace: null,
  };
}
