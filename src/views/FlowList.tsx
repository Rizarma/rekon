import { useState } from 'react';

import type { FlowMapVM } from '../analysis/flow';
import { formatMinor } from '../model';

export interface FlowListProps {
  map: FlowMapVM;
  selectedLinkId?: string | null;
  onSelectLink: (linkId: string) => void;
}

/** Alternative path list that is always available and becomes the primary view on narrow screens. */
export function FlowList({ map, selectedLinkId = null, onSelectLink }: FlowListProps) {
  const [open, setOpen] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 759px)').matches,
  );
  const nodeById = new Map(map.nodes.map((node) => [node.id, node]));
  const sourceNodes = map.nodes.filter((node) =>
    map.links.some((link) => link.fromNodeId === node.id),
  );

  return (
    <details
      className="flow-list sy-panel"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        Paths <span className="flow-list-count">({map.links.length})</span>
      </summary>
      <div className="flow-list-groups">
        {sourceNodes.map((source) => {
          const links = map.links.filter((link) => link.fromNodeId === source.id);
          return (
            <section
              key={source.id}
              className="flow-list-group"
              aria-label={`Paths from ${source.label}`}
            >
              <h3>{source.label}</h3>
              <ul className="flow-list-rows">
                {links.map((link) => {
                  const target = nodeById.get(link.toNodeId);
                  const targetLabel = target?.label ?? 'Destination';
                  const selected = selectedLinkId === link.id;
                  return (
                    <li key={link.id}>
                      <button
                        type="button"
                        className={`flow-list-row${selected ? ' is-selected' : ''}`}
                        aria-label={`${source.label} to ${targetLabel}`}
                        aria-pressed={selected}
                        data-flow-link-id={link.id}
                        onClick={() => onSelectLink(link.id)}
                      >
                        <span className="flow-list-route">
                          {source.label} <span aria-hidden="true">→</span> {targetLabel}
                        </span>
                        <span className="flow-list-meta">
                          <span className={`flow-kind-chip flow-kind-chip--${link.kind}`}>
                            {link.kindLabel}
                          </span>
                          {link.kind === 'internal-transfer' && (
                            <span className="flow-list-transfer-note">
                              Does not add to Spending
                            </span>
                          )}
                          {link.kind === 'withdrawal' && (
                            <span className="flow-list-transfer-note">
                              Cash on hand · not Spending
                            </span>
                          )}
                          {link.mixedFunding && (
                            <span className="flow-mixed-badge">
                              <span aria-hidden="true">?</span> Mixed funding
                            </span>
                          )}
                          <span className="flow-list-amount">
                            {formatMinor(link.amountMinor, map.currency)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </details>
  );
}
