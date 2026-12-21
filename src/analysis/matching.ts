import type { MatchDecision, Rules } from '../store';
import {
  analyzeEvents,
  collectEstimateBaseEvents,
  parseDecisionKey,
  type AnalysisReport,
  type BaseEvent,
  type CanonicalEvent,
  type MatchedOrderInfo,
} from './events';

interface MatchReasons {
  amountSame: boolean;
  methodSame: boolean;
  timeDifferenceMinutes: number | null;
  merchantMatched: boolean;
}

export interface MatchCandidate {
  id: string;
  gopay: BaseEvent;
  gojek: BaseEvent;
  date: string;
  amount: BaseEvent['amount'];
  reasons: MatchReasons;
}

interface MatchedPair {
  kind: 'confirmed' | 'auto';
  key?: string;
  gopay: BaseEvent;
  gojek: BaseEvent;
  reasons: MatchReasons;
}

export interface ResolvedMatchDecision {
  key: string;
  decision: MatchDecision;
  decidedAt: string;
  candidate: MatchCandidate;
  canUndo: boolean;
}

export interface EstimateOrder {
  event: BaseEvent;
  separated: boolean;
}

export interface MatchingAnalysis {
  matchedPairs: MatchedPair[];
  candidates: MatchCandidate[];
  resolved: ResolvedMatchDecision[];
  estimates: EstimateOrder[];
  orphanDecisionKeys: string[];
}

const MATCH_PREFIX = 'match:';
const MAX_TIME_DIFFERENCE_MINUTES = 180;
const AUTO_TIME_DIFFERENCE_MINUTES = 10;
const STOP_WORDS = new Set([
  'PEMBAYARAN',
  'PAYMENT',
  'QRIS',
  'GOPAY',
  'GOJEK',
  'GOFOOD',
  'GORIDE',
  'GOCAR',
  'GOSEND',
  'GOCORP',
  'TABUNGAN',
  'SALDO',
  'TRANSFER',
  'PEMBELIAN',
  'PESANAN',
  'ORDER',
  'DENGAN',
  'UNTUK',
  'DAN',
  'THE',
  'TOKO',
  'SHOP',
  'STORE',
  'WARUNG',
  'KEDAI',
  'INDONESIA',
]);

export function matchingKey(gopayId: string, gojekId: string): string {
  return `${MATCH_PREFIX}${JSON.stringify([gopayId, gojekId])}`;
}

export function withMatchDecision(
  rules: Rules,
  key: string,
  decision: MatchDecision,
  decidedAt: string,
): Rules {
  return {
    ...rules,
    matches: { ...(rules.matches ?? {}), [key]: { decision, decidedAt } },
  };
}

export function withoutMatchDecision(rules: Rules, key: string): Rules {
  const next = { ...(rules.matches ?? {}) };
  delete next[key];
  return { ...rules, matches: next };
}

function parseTimeToMinutes(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const zoneStripped = trimmed.replace(/\s+(WIB|WITA|WIT)$/i, '').trim();
  const match = /^(\d{1,2})[:.](\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(zoneStripped);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] === undefined ? 0 : Number(match[3]);
  const meridiem = match[4]?.toUpperCase();
  if (!Number.isInteger(hour) || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return null;
  }
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    else if (meridiem === 'PM' && hour !== 12) hour += 12;
  } else if (hour > 23) {
    return null;
  }
  return hour * 60 + minute;
}

function descriptionTokens(text: string): string[] {
  return text
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

function merchantMatched(gopay: BaseEvent, gojek: BaseEvent): boolean {
  const left = new Set(descriptionTokens(gopay.description));
  return descriptionTokens(gojek.description).some((token) => left.has(token));
}

function isGoPayPayment(event: BaseEvent): boolean {
  return (
    event.provider.trim().toLowerCase() === 'gopay' &&
    event.kind === 'debit' &&
    event.amount.minor < 0 &&
    (event.entryType === 'payment' ||
      event.entryType === 'purchase' ||
      event.entryType === 'other' ||
      event.entryType === undefined) &&
    !/\bcoins?\b/i.test(event.description)
  );
}

function isGojekOrder(event: BaseEvent): boolean {
  return event.provider.trim().toLowerCase() === 'gojek' && event.kind === 'debit';
}

function hasGoPayMethod(event: BaseEvent): boolean {
  return /\bgopay\b/i.test(event.row.paymentMethod ?? '');
}

function reasonsFor(gopay: BaseEvent, gojek: BaseEvent): MatchReasons | null {
  if (gopay.date !== gojek.date) return null;
  if (
    gopay.amount.currency !== gojek.amount.currency ||
    Math.abs(gopay.amount.minor) !== Math.abs(gojek.amount.minor)
  ) {
    return null;
  }
  const methodSame = hasGoPayMethod(gojek);
  if (!methodSame) return null;

  const gopayMinutes = parseTimeToMinutes(gopay.row.time);
  const gojekMinutes = parseTimeToMinutes(gojek.row.time);
  const timeDifferenceMinutes =
    gopayMinutes !== null && gojekMinutes !== null ? Math.abs(gopayMinutes - gojekMinutes) : null;
  const merchantMatchedValue = merchantMatched(gopay, gojek);

  if (timeDifferenceMinutes !== null && timeDifferenceMinutes > MAX_TIME_DIFFERENCE_MINUTES) {
    return null;
  }

  return {
    amountSame: true,
    methodSame,
    timeDifferenceMinutes,
    merchantMatched: merchantMatchedValue,
  };
}

function isStrongMatch(reasons: MatchReasons): boolean {
  return (
    reasons.merchantMatched &&
    reasons.timeDifferenceMinutes !== null &&
    reasons.timeDifferenceMinutes <= AUTO_TIME_DIFFERENCE_MINUTES
  );
}

function candidateFor(gopay: BaseEvent, gojek: BaseEvent, reasons: MatchReasons): MatchCandidate {
  return {
    id: matchingKey(gopay.id, gojek.id),
    gopay,
    gojek,
    date: gopay.date,
    amount: gopay.amount,
    reasons,
  };
}

function sortCandidates(candidates: MatchCandidate[]): MatchCandidate[] {
  return candidates.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Math.abs(b.amount.minor) - Math.abs(a.amount.minor) ||
      a.id.localeCompare(b.id),
  );
}

function fallbackReasons(gopay: BaseEvent, gojek: BaseEvent): MatchReasons {
  const gopayMinutes = parseTimeToMinutes(gopay.row.time);
  const gojekMinutes = parseTimeToMinutes(gojek.row.time);
  return {
    amountSame:
      gopay.amount.currency === gojek.amount.currency &&
      Math.abs(gopay.amount.minor) === Math.abs(gojek.amount.minor),
    methodSame: hasGoPayMethod(gojek),
    timeDifferenceMinutes:
      gopayMinutes !== null && gojekMinutes !== null ? Math.abs(gopayMinutes - gojekMinutes) : null,
    merchantMatched: merchantMatched(gopay, gojek),
  };
}

/**
 * Menganalisis kecocokan pembayaran GoPay dengan pesanan Gojek. Nominal selalu
 * bersumber dari GoPay; pesanan Gojek hanya memasok rincian setelah cocok.
 */
export function analyzeMatching(
  reports: readonly AnalysisReport[],
  rules: Rules,
  canonicalEvents?: readonly CanonicalEvent[],
): MatchingAnalysis {
  const ledgerEvents = canonicalEvents ?? analyzeEvents(reports, rules).events;
  const gopayEvents = ledgerEvents.filter(isGoPayPayment);
  const gojekEvents = collectEstimateBaseEvents(reports).filter(isGojekOrder);
  const gopayById = new Map<string, BaseEvent>();
  for (const event of gopayEvents) {
    gopayById.set(event.id, event);
    for (const memberId of event.memberIds) {
      if (!gopayById.has(memberId)) gopayById.set(memberId, event);
    }
  }
  const gojekById = new Map(gojekEvents.map((event) => [event.id, event]));

  const matchedPairs: MatchedPair[] = [];
  const resolved: ResolvedMatchDecision[] = [];
  const orphanDecisionKeys: string[] = [];
  const usedGopay = new Set<string>();
  const usedGojek = new Set<string>();
  const separatedRecords = new Map<
    string,
    { record: Rules['matches'][string]; gopay: BaseEvent; gojek: BaseEvent }
  >();

  const decisionEntries = Object.entries(rules.matches ?? {}).sort(
    (a, b) => a[1].decidedAt.localeCompare(b[1].decidedAt) || a[0].localeCompare(b[0]),
  );

  for (const [key, record] of decisionEntries) {
    const pair = parseDecisionKey(key, MATCH_PREFIX);
    if (!pair) continue;
    const gopay = gopayById.get(pair[0]);
    const gojek = gojekById.get(pair[1]);
    if (!gopay || !gojek) {
      orphanDecisionKeys.push(key);
      continue;
    }
    if (record.decision === 'confirmed') {
      if (usedGopay.has(gopay.id) || usedGojek.has(gojek.id)) continue;
      usedGopay.add(gopay.id);
      usedGojek.add(gojek.id);
      const reasons = reasonsFor(gopay, gojek) ?? fallbackReasons(gopay, gojek);
      matchedPairs.push({ kind: 'confirmed', key, gopay, gojek, reasons });
      resolved.push({
        key,
        decision: 'confirmed',
        decidedAt: record.decidedAt,
        candidate: candidateFor(gopay, gojek, reasons),
        canUndo: true,
      });
    } else {
      separatedRecords.set(key, { record, gopay, gojek });
    }
  }

  // Pasangan yang sudah diputuskan terpisah tidak boleh muncul lagi sebagai kandidat.
  const separatedKeys = new Set(separatedRecords.keys());
  const remainingGopay = gopayEvents.filter((event) => !usedGopay.has(event.id));
  const candidateGojek = gojekEvents.filter(
    (event) => !usedGojek.has(event.id) && hasGoPayMethod(event),
  );

  const plausible: MatchCandidate[] = [];
  const degreeGopay = new Map<string, number>();
  const degreeGojek = new Map<string, number>();
  for (const gopay of remainingGopay) {
    for (const gojek of candidateGojek) {
      const key = matchingKey(gopay.id, gojek.id);
      if (separatedKeys.has(key)) continue;
      const reasons = reasonsFor(gopay, gojek);
      if (!reasons) continue;
      plausible.push(candidateFor(gopay, gojek, reasons));
      degreeGopay.set(gopay.id, (degreeGopay.get(gopay.id) ?? 0) + 1);
      degreeGojek.set(gojek.id, (degreeGojek.get(gojek.id) ?? 0) + 1);
    }
  }

  for (const candidate of sortCandidates([...plausible])) {
    if (usedGopay.has(candidate.gopay.id) || usedGojek.has(candidate.gojek.id)) continue;
    const uniqueForBoth =
      degreeGopay.get(candidate.gopay.id) === 1 && degreeGojek.get(candidate.gojek.id) === 1;
    if (!uniqueForBoth || !isStrongMatch(candidate.reasons)) continue;
    usedGopay.add(candidate.gopay.id);
    usedGojek.add(candidate.gojek.id);
    matchedPairs.push({
      kind: 'auto',
      gopay: candidate.gopay,
      gojek: candidate.gojek,
      reasons: candidate.reasons,
    });
  }

  const candidates = sortCandidates(
    plausible.filter(
      (candidate) =>
        !usedGopay.has(candidate.gopay.id) &&
        !usedGojek.has(candidate.gojek.id) &&
        !separatedKeys.has(candidate.id),
    ),
  );

  const matchedGojekIds = new Set(matchedPairs.map((pair) => pair.gojek.id));
  const matchedGopayIds = new Set(matchedPairs.map((pair) => pair.gopay.id));

  for (const [key, entry] of separatedRecords) {
    if (usedGopay.has(entry.gopay.id) || matchedGojekIds.has(entry.gojek.id)) continue;
    if (matchedGopayIds.has(entry.gopay.id)) continue;
    const reasons =
      reasonsFor(entry.gopay, entry.gojek) ?? fallbackReasons(entry.gopay, entry.gojek);
    resolved.push({
      key,
      decision: 'separated',
      decidedAt: entry.record.decidedAt,
      candidate: candidateFor(entry.gopay, entry.gojek, reasons),
      canUndo: true,
    });
  }

  const separatedOrderIds = new Set<string>();
  for (const entry of separatedRecords.values()) {
    if (!matchedGojekIds.has(entry.gojek.id)) separatedOrderIds.add(entry.gojek.id);
  }

  resolved.sort((a, b) => b.decidedAt.localeCompare(a.decidedAt) || a.key.localeCompare(b.key));

  const estimates: EstimateOrder[] = gojekEvents
    .filter((event) => !matchedGojekIds.has(event.id))
    .map((event) => ({ event, separated: separatedOrderIds.has(event.id) }));

  return {
    matchedPairs,
    candidates,
    resolved,
    estimates,
    orphanDecisionKeys,
  };
}

function formatMatchedDescription(service: string | undefined, merchant: string): string {
  const cleanService = service?.trim();
  const cleanMerchant = merchant.trim();
  if (!cleanService) return cleanMerchant || 'Pesanan Gojek';
  if (!cleanMerchant) return cleanService;
  if (cleanMerchant.toLowerCase().includes(cleanService.toLowerCase())) return cleanMerchant;
  return `${cleanService} · ${cleanMerchant}`;
}

/** Menerapkan hasil pencocokan ke kejadian kanonik tanpa menambah Pengeluaran kedua. */
export function applyMatchesToEvents(
  events: readonly CanonicalEvent[],
  analysis: MatchingAnalysis,
): CanonicalEvent[] {
  const pairs = analysis.matchedPairs;
  return events.map((event) => {
    const pair = pairs.find(
      (item) => item.gopay.id === event.id || event.memberIds.includes(item.gopay.id),
    );
    if (!pair) return event;
    const gojekEvidence = pair.gojek.evidence.filter(
      (evidence) => !event.evidence.some((existing) => existing.id === evidence.id),
    );
    const service = pair.gojek.row.service;
    const merchant = pair.gojek.row.description || service || 'Pesanan Gojek';
    const matchedOrder: MatchedOrderInfo = {
      ...(service ? { service } : {}),
      merchant,
      ...(pair.gojek.externalIds[0] ? { externalId: pair.gojek.externalIds[0] } : {}),
      ...(pair.gojek.row.time ? { time: pair.gojek.row.time } : {}),
      ...(pair.gojek.row.paymentMethod ? { paymentMethod: pair.gojek.row.paymentMethod } : {}),
    };
    return {
      ...event,
      description: formatMatchedDescription(service, merchant),
      entryType: 'payment',
      evidence: [...event.evidence, ...gojekEvidence],
      externalIds: [...new Set([...event.externalIds, ...pair.gojek.externalIds])],
      matchedOrder,
    };
  });
}
