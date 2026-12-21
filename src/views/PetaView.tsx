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

/** Rute Peta aliran dana: diagram tiga kolom, daftar jalur, dan drawer bukti sumber. */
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
  const projectLabel = filters.project === 'tanpa' ? 'Tanpa penanda proyek' : filters.project;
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
    <section className="peta-view" aria-labelledby="peta-heading">
      <header className="view-head">
        <p className="eyebrow">PETA ALIRAN DANA</p>
        <h1 id="peta-heading" tabIndex={-1}>
          Peta aliran dana
        </h1>
        <p className="view-lead">Pilih jalur untuk melihat transaksi dan bukti sumbernya.</p>
      </header>

      {!hasReports ? (
        <div className="empty-state">
          <h2>Belum ada aliran dana untuk ditampilkan</h2>
          <p>Impor laporan lebih dulu agar Rekon bisa memetakan perpindahan dana.</p>
          <a className="btn-primary empty-action" href="#/laporan">
            Tambah laporan
          </a>
        </div>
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
            <div className="empty-state empty-state-compact">
              <h2>Pesanan Gojek tanpa bukti pembayaran belum bisa digambar di Peta aliran dana.</h2>
              <a className="btn-ghost empty-action" href="#/laporan">
                Lihat perkiraan di Laporan &amp; data
              </a>
            </div>
          ) : !map.hasFlows ? (
            <div className="flow-empty">
              <h2>Tidak ada aliran dana untuk filter ini.</h2>
              <p>Ubah bulan, mata uang, atau Penanda proyek.</p>
              {projectActive && (
                <button type="button" className="btn-ghost" onClick={onClearProjectFilter}>
                  Hapus filter Penanda proyek
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="flow-metrics">
                <span>Pengeluaran {formatMinor(map.metrics.expenseMinor, map.currency)}</span>
                <span aria-hidden="true"> · </span>
                {projectActive ? (
                  <span>Penanda proyek: {projectLabel}</span>
                ) : (
                  <span>
                    Transfer internal {formatMinor(map.metrics.internalTransferMinor, map.currency)}{' '}
                    (tidak menambah Pengeluaran)
                  </span>
                )}
                {map.metrics.mixedFundingAccountCount > 0 && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="flow-mixed-count">
                      {map.metrics.mixedFundingAccountCount} rekening dengan dana bercampur
                    </span>
                  </>
                )}
              </div>

              {hasInternal && !projectActive && (
                <p className="flow-internal-note">
                  Jalur Transfer internal menunjukkan uang yang berpindah antar rekening atau dompet
                  sendiri. Nominal transfer tidak menambah Pengeluaran gabungan.
                </p>
              )}

              <div className="flow-card">
                <div className="flow-map-scroll">
                  <FlowMapSvg
                    map={map}
                    selectedLinkId={selectedLinkId}
                    onSelectLink={(linkId) => onSelectLink?.(linkId)}
                  />
                </div>
                <div className="flow-legend" aria-label="Legenda peta aliran dana">
                  <div className="flow-legend-items">
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--in" aria-hidden="true" />
                      Pemasukan
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--out" aria-hidden="true" />
                      Pengeluaran
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--internal" aria-hidden="true" />
                      Transfer internal
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--warn" aria-hidden="true" />
                      Dana belum terlacak
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--neutral" aria-hidden="true" />
                      Pelunasan pokok (bukan Pengeluaran)
                    </span>
                    <span className="flow-legend-item">
                      <span className="legend-swatch legend-swatch--mixed" aria-hidden="true">
                        ?
                      </span>
                      Dana bercampur
                    </span>
                  </div>
                  <p className="flow-legend-note">? Dana bercampur: {map.mixedFundingNote}</p>
                  {projectActive && (
                    <p className="flow-project-note">
                      Tujuan belanja disaring ke Penanda proyek &quot;{projectLabel}&quot;.
                      Rekening, transfer internal, dan Pemasukan tetap tampil sebagai konteks dana.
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
