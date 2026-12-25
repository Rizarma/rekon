import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { resolveLegacyHashTarget, resolvePathLocation } from '../src/routing';
import { SinyalShell } from '../src/ui/SinyalShell';
import { NotFoundView } from '../src/views/NotFoundView';

describe('404 Not Found routing & Quickjump view', () => {
  it('mengarahkan rute tidak dikenal dan path bertingkat ke not-found sambil menjaga rute valid serta redirect lama', () => {
    expect(resolvePathLocation('/', '').location.view).toBe('ringkasan');
    expect(resolvePathLocation('/index.html', '').location.view).toBe('ringkasan');
    expect(resolvePathLocation('/cashflow', '').location.view).toBe('peta');
    expect(resolvePathLocation('/transactions', '?mode=sources').location).toMatchObject({
      view: 'transaksi',
      txMode: 'sources',
      txModeExplicit: true,
    });
    expect(resolvePathLocation('/reviews', '')).toMatchObject({
      location: { view: 'transaksi', txMode: 'decisions', txModeExplicit: true },
      hrefToReplace: 'transactions?mode=decisions',
    });
    expect(resolvePathLocation('/reports', '')).toMatchObject({
      location: { view: 'transaksi', txMode: 'sources', txModeExplicit: true },
      hrefToReplace: 'transactions?mode=sources',
    });

    for (const unknown of ['/budgets', '/budgets/2026', '/transactions/123', '/cashflow/extra']) {
      expect(resolvePathLocation(unknown, '')).toMatchObject({
        location: { view: 'not-found', notFoundPath: unknown },
        hrefToReplace: null,
      });
    }

    expect(resolveLegacyHashTarget('#/reviews')?.href).toBe('transactions?mode=decisions');
    expect(resolveLegacyHashTarget('#/unknown')).toBeNull();
  });

  it('merender Quickjump 404 di dalam SinyalShell tanpa tab aktif dan dengan tautan root-relative', () => {
    const html = renderToStaticMarkup(
      <SinyalShell
        view="not-found"
        title="Page not found"
        headingId="not-found-heading"
        pendingReview={2}
        hidePageHead
      >
        <NotFoundView missingPath="/budgets/2026" />
      </SinyalShell>,
    );

    expect(html).toContain('404 · Page not found');
    expect(html).toContain('Jump to a valid view');
    expect(html).toContain('<code>/budgets/2026</code>');
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/cashflow"');
    expect(html).toContain('href="/transactions"');
    expect(html).toContain('href="/transactions?mode=sources"');
    expect(html).toContain('href="/transactions?mode=decisions"');
    expect(html).toContain('Local reports in this browser are unaffected.');
    expect(html).not.toContain('aria-current="page"');
    expect(html).not.toContain('class="sy-page-head"');
  });
});
