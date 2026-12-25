import { useState } from 'react';

import type { FlowLinkKind, FlowMapVM, FlowNodeVM } from '../analysis/flow';
import { formatMinor } from '../model';

export interface FlowMapSvgProps {
  map: FlowMapVM;
  selectedLinkId?: string | null;
  onSelectLink: (linkId: string) => void;
}

const COL_X = [36, 280, 840] as const;
const COL_W = [160, 170, 224] as const;
const NODE_H = 52;
const ROW_STEP = 78;
const TOP = 72;
const RAIL_X = 610;

function nodeY(node: FlowNodeVM): number {
  return TOP + node.order * ROW_STEP;
}

function strokeClass(link: { kind: FlowLinkKind; fromNodeId: string }): string {
  if (link.kind === 'income') return 'in';
  if (link.kind === 'interest-fee') {
    return link.fromNodeId === 'external:interest' ? 'in' : 'warn';
  }
  if (link.kind === 'expense') return 'out';
  if (link.kind === 'internal-transfer') return 'internal';
  if (link.kind === 'principal-repayment' || link.kind === 'withdrawal') return 'neutral';
  return 'warn';
}

function linkPath(link: { kind: FlowLinkKind }, from: FlowNodeVM, to: FlowNodeVM): string {
  const fromRight = COL_X[from.column] + COL_W[from.column];
  const y1 = nodeY(from) + NODE_H / 2;
  const y2 = nodeY(to) + NODE_H / 2;
  if (link.kind === 'internal-transfer') {
    const midY = (y1 + y2) / 2;
    return `M ${fromRight} ${y1} C 545 ${y1}, ${RAIL_X} ${y1}, ${RAIL_X} ${midY} C ${RAIL_X} ${y2}, 545 ${y2}, ${fromRight} ${y2}`;
  }
  const toLeft = COL_X[to.column];
  const control = Math.max(60, (toLeft - fromRight) / 2);
  return `M ${fromRight} ${y1} C ${fromRight + control} ${y1}, ${toLeft - control} ${y2}, ${toLeft} ${y2}`;
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function amountLabel(link: FlowMapVM['links'][number], currency: string): string {
  if (link.kind === 'internal-transfer') {
    return `Internal transfer ${formatMinor(link.amountMinor, currency)}`;
  }
  const sign =
    link.kind === 'income' || link.fromNodeId === 'external:interest'
      ? '+'
      : link.kind === 'expense' || link.toNodeId === 'target:interest-fee'
        ? '-'
        : '';
  return `${sign}${formatMinor(link.amountMinor, currency)}`;
}

/** Three-column SVG diagram; every path can be focused and activated with Enter/Space. */
export function FlowMapSvg({ map, selectedLinkId = null, onSelectLink }: FlowMapSvgProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const nodeById = new Map(map.nodes.map((node) => [node.id, node]));
  const perColumn = [0, 1, 2].map(
    (column) => map.nodes.filter((node) => node.column === column).length,
  );
  const maxNodes = Math.max(1, ...perColumn);
  const height = Math.max(460, maxNodes * ROW_STEP + 120);
  const showAllLabels = map.links.length <= 12;
  const maxExpense = map.links
    .filter((link) => link.kind === 'expense')
    .reduce((max, link) => (link.amountMinor > max ? link.amountMinor : max), 0n);

  return (
    <svg
      className="flow-svg"
      viewBox={`0 0 1100 ${height}`}
      width="100%"
      role="group"
      aria-label="Cashflow diagram"
      preserveAspectRatio="xMidYMin meet"
    >
      <defs>
        <pattern
          id="flow-mixed"
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(35)"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="8"
            stroke="var(--sy-amber)"
            strokeOpacity="0.72"
            strokeWidth="2"
          />
        </pattern>
      </defs>

      <text x={COL_X[0]} y="30" className="flow-col-heading">
        EXTERNAL SOURCES
      </text>
      <text x={COL_X[1]} y="30" className="flow-col-heading">
        ACCOUNTS &amp; WALLETS
      </text>
      <text x={COL_X[2]} y="30" className="flow-col-heading">
        DESTINATIONS
      </text>

      {map.links.map((link) => {
        const from = nodeById.get(link.fromNodeId);
        const to = nodeById.get(link.toNodeId);
        if (!from || !to) return null;
        const d = linkPath(link, from, to);
        const fromLabel = from.label;
        const toLabel = to.label;
        const selected = selectedLinkId === link.id;
        const hovered = hoveredId === link.id;
        const dimmed = selectedLinkId !== null && !selected;
        const isInternal = link.kind === 'internal-transfer';
        const fromRight = COL_X[from.column] + COL_W[from.column];
        const toLeft = isInternal ? fromRight : COL_X[to.column];
        const y1 = nodeY(from) + NODE_H / 2;
        const y2 = nodeY(to) + NODE_H / 2;
        const midX = isInternal ? RAIL_X : (fromRight + toLeft) / 2;
        const midY = (y1 + y2) / 2;
        const ratio =
          link.kind === 'expense' && maxExpense > 0n
            ? Number((link.amountMinor * 100n) / maxExpense) / 100
            : 0;
        const baseWidth = 2 + (link.kind === 'expense' ? 8 * Math.sqrt(ratio) : 0);
        const strokeWidth = baseWidth + (selected ? 2 : hovered ? 1 : 0);
        const tone = strokeClass(link);
        const label = amountLabel(link, map.currency);
        const labelVisible = showAllLabels || selected || hovered;
        const labelWidth = label.length * 6.2 + 14;
        const labelX = isInternal ? RAIL_X + 10 : midX - labelWidth / 2;
        const labelY = isInternal ? midY + 8 : midY - 4;
        const ariaLabel = `${fromLabel} to ${toLabel}, ${link.kindLabel}, ${formatMinor(link.amountMinor, map.currency)}${link.mixedFunding ? ', Mixed funding' : ''}`;
        const arrowPoints = isInternal
          ? `${toLeft},${y2} ${toLeft + 8},${y2 - 4} ${toLeft + 8},${y2 + 4}`
          : `${toLeft},${y2} ${toLeft - 8},${y2 - 4} ${toLeft - 8},${y2 + 4}`;
        return (
          <g
            key={link.id}
            className={`flow-link flow-link--${link.kind}${selected ? ' is-selected' : ''}${dimmed ? ' is-dimmed' : ''}`}
            data-flow-link-id={link.id}
            role="button"
            tabIndex={0}
            aria-label={ariaLabel}
            aria-pressed={selected}
            onClick={() => onSelectLink(link.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelectLink(link.id);
              }
            }}
            onMouseEnter={() => setHoveredId(link.id)}
            onMouseLeave={() => setHoveredId((current) => (current === link.id ? null : current))}
            onFocus={() => setHoveredId(link.id)}
            onBlur={() => setHoveredId((current) => (current === link.id ? null : current))}
          >
            <path d={d} className="flow-casing" strokeWidth={strokeWidth + 4} />
            <path
              d={d}
              className={`flow-path flow-path--${tone}${link.kind === 'untracked' || link.kind === 'needs-review' ? ' is-dashed' : ''}`}
              strokeWidth={strokeWidth}
            />
            {link.mixedFunding && (
              <path
                d={d}
                className="flow-mixed-overlay"
                stroke="url(#flow-mixed)"
                strokeWidth={strokeWidth}
              />
            )}
            <polygon
              points={arrowPoints}
              className={`flow-arrow flow-arrow--${tone}`}
              aria-hidden="true"
            />
            {isInternal && (
              <text x={toLeft + 12} y={y2 - 8} className="flow-internal-glyph" aria-hidden="true">
                ⇄
              </text>
            )}
            {link.mixedFunding && (
              <g className="flow-mixed-badge-svg" aria-hidden="true">
                <circle cx={fromRight - 10} cy={y1 - 8} r="8" />
                <text x={fromRight - 10} y={y1 - 4.5}>
                  ?
                </text>
              </g>
            )}
            <path d={d} className="flow-hit-area" strokeWidth={24} />
            {labelVisible && (
              <g className="flow-amount-label" transform={`translate(${labelX}, ${labelY})`}>
                <rect x="0" y="-12" width={labelWidth} height="20" rx="6" />
                <text x="7" y="2">
                  {label}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {map.nodes.map((node) => {
        const x = COL_X[node.column];
        const y = nodeY(node);
        const width = COL_W[node.column];
        return (
          <g
            key={node.id}
            className={`flow-node flow-node--${node.kind}`}
            transform={`translate(${x}, ${y})`}
          >
            <title>{node.label}</title>
            <rect width={width} height={NODE_H} rx="14" className="flow-node-box" />
            <text x="12" y="22" className="flow-node-title">
              {truncate(node.label, node.column === 2 ? 28 : 20)}
            </text>
            {node.sublabel && (
              <text x="12" y="40" className="flow-node-sub">
                {truncate(node.sublabel, 34)}
              </text>
            )}
            {!node.sublabel && node.column === 2 && (
              <text x="12" y="40" className="flow-node-sub">
                {node.kind === 'untracked' ||
                node.kind === 'withdrawal' ||
                node.kind === 'card-principal' ||
                node.kind === 'interest-fee' ||
                node.kind === 'needs-review'
                  ? `-${formatMinor(node.amountMinor, map.currency)}`
                  : formatMinor(node.amountMinor, map.currency)}
              </text>
            )}
            {!node.sublabel && node.column === 0 && (
              <text x="12" y="40" className="flow-node-sub">
                +{formatMinor(node.amountMinor, map.currency)}
              </text>
            )}
            {node.mixedFunding && (
              <g className="flow-node-mixed" aria-label="Mixed funding">
                <circle cx={width - 14} cy="14" r="9" />
                <text x={width - 14} y="18">
                  ?
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
