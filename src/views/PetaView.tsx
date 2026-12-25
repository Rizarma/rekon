import { useEffect, useRef } from 'react';

import type { FlowMapVM } from '../analysis/flow';
import { formatMinor } from '../model';
import { FilterBar } from '../ui/FilterBar';
import type { FilterOptions, FilterState } from '../ui/filters';
import { FlowDrawer } from './FlowDrawer';
import { FlowList } from './FlowList';
import { FlowMapSvg } from './FlowMapSvg';

export interface PetaViewProps {
  map: FlowMapVM;
  filters: FilterState;
  filterOptions: FilterOptions;
  hasReports: boolean;
  onlyEstimates?: boolean;
  selectedLinkId?: string | null;
  locked?: boolean;
  onFiltersChange: (next: FilterState) => void;
  onClearProjectFilter: () => void;
  onSelectLink?: (linkId: string | null) => void;
  onOpenPage?: (reportKey: string, page: number) => void;
  onOpenReview?: () => void;
}

/** Cashflow route: three-column diagram, path list, and source evidence drawer. */
export function PetaView({
  map,
  filters,
  filterOptions,
  hasReports,
  onlyEstimates = false,
  selectedLinkId = null,
  locked = false,
  onFiltersChange,
  onClearProjectFilter,
  onSelectLink,
  onOpenPage,
  onOpenReview,
}: PetaViewProps) {
  const projectActive = filters.project !== 'semua';
  const projectLabel = filters.project === 'tanpa' ? 'No tag' : filters.project;
  const nodeById = new Map(map.nodes.map((node) => [node.id, node]));
  const selectedLink = selectedLinkId
    ? (map.links.find((link) => link.id === selectedLinkId) ?? null)
    : null;
  const hasInternal = map.metrics.internalTransferMinor > 0n;
  const lastSelectedRef = useRef<string | null>(null);
  const wasDrawerOpenRef = useRef(false);

  useEffect(() => {
    if (selectedLink) {
      lastSelectedRef.current = selectedLink.id;
      wasDrawerOpenRef.current = true;
      return;
    }
    if (!wasDrawerOpenRef.current) return;
    wasDrawerOpenRef.current = false;
    const linkId = lastSelectedRef.current;
    if (!linkId) return;
    const candidates = [...document.querySelectorAll<HTMLElement>('[data-flow-link-id]')].filter(
      (element) => element.dataset.flowLinkId === linkId && element.getClientRects().length > 0,
    );
    const target = candidates[0] ?? document.getElementById('peta-heading');
    target?.focus();
  }, [selectedLink]);

  return (
    <section className="peta-view sy-view" aria-labelledby="peta-heading">
      {!hasReports ? (
        <section
          className="sy-panel sy-empty-state"
          data-empty-state="no-reports"
          aria-labelledby="money-flow-empty-title"
        >
          <h2 id="money-flow-empty-title">No cash flow to show yet.</h2>
          <p>Import a report first so Rekon can map how funds move.</p>
          <a className="sy-btn sy-btn--primary" href="transactions?mode=sources">
            Add a report
          </a>
        </section>
      ) : (
        <>
          <FilterBar
            filters={filters}
            options={filterOptions}
            disabled={locked}
            onChange={onFiltersChange}
            onClearProject={onClearProjectFilter}
          />

          {onlyEstimates ? (
            <section
              className="sy-panel sy-empty-state"
              data-empty-state="estimates-only"
              aria-labelledby="money-flow-estimates-title"
            >
              <h2 id="money-flow-estimates-title">
                Gojek orders need payment evidence to appear on the Cashflow map.
              </h2>
              <a className="sy-btn sy-btn--ghost" href="transactions?mode=sources&focus=estimates">
                See estimates in Sources
              </a>
            </section>
          ) : !map.hasFlows ? (
            <section
              className="sy-panel sy-empty-state"
              data-empty-state="no-flow"
              aria-labelledby="money-flow-filter-empty-title"
            >
              <h2 id="money-flow-filter-empty-title">No cash flow for this filter.</h2>
              <p>Change the month, currency, or tag.</p>
              {projectActive && (
                <button
                  type="button"
                  className="sy-btn sy-btn--ghost"
                  onClick={onClearProjectFilter}
                >
                  Clear tag filter
                </button>
              )}
            </section>
          ) : (
            <>
              <div className="flow-metrics sy-flow-metrics">
                <span>Spending {formatMinor(map.metrics.expenseMinor, map.currency)}</span>
                <span aria-hidden="true"> · </span>
                {projectActive ? (
                  <span>Tag: {projectLabel}</span>
                ) : (
                  <span>
                    Internal transfers{' '}
                    {formatMinor(map.metrics.internalTransferMinor, map.currency)} (not included in
                    Spending)
                  </span>
                )}
                {map.metrics.mixedFundingAccountCount > 0 && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="flow-mixed-count sy-flow-mixed-count">
                      {map.metrics.mixedFundingAccountCount} accounts with mixed funding
                    </span>
                  </>
                )}
              </div>

              {hasInternal && !projectActive && (
                <p className="flow-internal-note sy-flow-note">
                  Internal transfer paths show money moving between your own accounts or wallets.
                  The amount does not add to combined Spending.
                </p>
              )}

              <div className="flow-card sy-panel sy-flow-card">
                <div className="flow-map-scroll sy-flow-map-scroll">
                  <FlowMapSvg
                    map={map}
                    selectedLinkId={selectedLinkId}
                    onSelectLink={(linkId) => onSelectLink?.(linkId)}
                  />
                </div>
                <div className="flow-legend sy-flow-legend" aria-label="Cashflow legend">
                  <div className="flow-legend-items sy-flow-legend-items">
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--in" aria-hidden="true" />
                      Income
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--out" aria-hidden="true" />
                      Spending
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--internal" aria-hidden="true" />
                      Internal transfer
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--warn" aria-hidden="true" />
                      Untracked funds
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--neutral" aria-hidden="true" />
                      Cash withdrawal (not Spending)
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--neutral" aria-hidden="true" />
                      Card principal (not Spending)
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--mixed" aria-hidden="true">
                        ?
                      </span>
                      Mixed funding
                    </span>
                  </div>
                  <p className="flow-legend-note sy-flow-legend-note">
                    ? Mixed funding: {map.mixedFundingNote}
                  </p>
                  {projectActive && (
                    <p className="flow-project-note sy-flow-project-note">
                      Spending destinations are filtered to tag &quot;{projectLabel}&quot;.
                      Accounts, internal transfers, and Income stay visible as funding context.
                    </p>
                  )}
                </div>
              </div>

              <FlowList
                map={map}
                selectedLinkId={selectedLinkId}
                onSelectLink={(linkId) => onSelectLink?.(linkId)}
              />

              {selectedLink && (
                <FlowDrawer
                  link={selectedLink}
                  fromLabel={nodeById.get(selectedLink.fromNodeId)?.label ?? ''}
                  toLabel={nodeById.get(selectedLink.toNodeId)?.label ?? ''}
                  locked={locked}
                  onClose={() => onSelectLink?.(null)}
                  {...(onOpenPage ? { onOpenPage } : {})}
                  {...(onOpenReview ? { onOpenReview } : {})}
                />
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
