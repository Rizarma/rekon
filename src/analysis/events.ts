import type {
  CurrencyCode,
  ImportResult,
  Money,
  MutationEntryType,
  MutationKind,
  Row,
  Statement,
} from '../model';
import type { DedupeDecision, Rules } from '../store';

/** Input minimal untuk analisis: kunci entri UI, id laporan, dan hasil ekstraksi. */
export interface AnalysisReport {
  key: string;
  id: string;
  result: ImportResult;
}

export interface EvidenceRef {
  id: string;
  reportKey: string;
  reportId: string;
  fileName: string;
  provider: string;
  accountLabel?: string;
  pages: number[];
  statementIndex: number;
  rowIndex: number;
}

export interface MatchedOrderInfo {
  service?: string;
  merchant: string;
  externalId?: string;
  time?: string;
  paymentMethod?: string;
}

export interface BaseEvent {
  id: string;
  accountKey: string;
  provider: string;
  account?: string;
  variant: string;
  currency: CurrencyCode;
  date: string;
  description: string;
  kind: MutationKind;
  entryType?: MutationEntryType;
  amount: Money;
  row: Row;
  externalIds: string[];
  evidence: EvidenceRef[];
}

export interface CanonicalEvent extends BaseEvent {
  memberIds: string[];
  matchedOrder?: MatchedOrderInfo;
}

export interface DuplicateCandidate {
  id: string;
  left: BaseEvent;
  right: BaseEvent;
  date: string;
  amount: Money;
  evidenceCount: number;
}

export interface ResolvedDedupeDecision {
  key: string;
  decision: DedupeDecision;
  decidedAt: string;
  leftId: string;
  rightId: string;
  date: string;
  amount: Money;
  description: string;
  evidenceCount: number;
  canUndo: boolean;
}

export interface EventsAnalysis {
  events: CanonicalEvent[];
  candidates: DuplicateCandidate[];
  resolved: ResolvedDedupeDecision[];
  orphanDecisionKeys: string[];
}

export interface EventCurrencySummary {
  currency: CurrencyCode;
  transactions: number;
  debitMinor: bigint;
  creditMinor: bigint;
}

export function evidenceId(reportKey: string, statementIndex: number, rowIndex: number): string {
  return `${reportKey}:${statementIndex}:${rowIndex}`;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toUpperCase();
}

function uniqueReports(reports: readonly AnalysisReport[]): AnalysisReport[] {
  const seen = new Set<string>();
  const out: AnalysisReport[] = [];
  for (const report of reports) {
    const identity = report.result.fingerprint ?? report.id;
    if (seen.has(identity)) continue;
    seen.add(identity);
    out.push(report);
  }
  return out;
}

function statementAccountKey(statement: Statement): string {
  const provider = statement.provider.trim().toLowerCase();
  const account = (statement.account ?? statement.variant).trim().toLowerCase();
  return `${provider}::${account}::${statement.currency.toUpperCase()}::${statement.cardLast4 ?? ''}`;
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function makeEvidence(
  report: AnalysisReport,
  statementIndex: number,
  rowIndex: number,
  statement: Statement,
  row: Row,
): EvidenceRef {
  return {
    id: evidenceId(report.key, statementIndex, rowIndex),
    reportKey: report.key,
    reportId: report.key,
    fileName: report.result.fileName,
    provider: statement.provider,
    ...(statement.account ? { accountLabel: statement.account } : {}),
    pages: [...row.pages],
    statementIndex,
    rowIndex,
  };
}

interface Seed {
  reportOrder: number;
  evidence: EvidenceRef;
  row: Row;
  statement: Statement;
  accountKey: string;
  externalId?: string;
  signature: string;
}

function buildBaseEvent(id: string, seeds: Seed[]): BaseEvent {
  const first = seeds[0];
  if (!first) {
    throw new Error('Kejadian dasar membutuhkan setidaknya satu bukti.');
  }
  const ordered = [...seeds].sort(
    (a, b) =>
      a.reportOrder - b.reportOrder ||
      a.evidence.statementIndex - b.evidence.statementIndex ||
      a.evidence.rowIndex - b.evidence.rowIndex,
  );
  const firstSeed = ordered[0] ?? first;
  const row = firstSeed.row;
  return {
    id,
    accountKey: firstSeed.accountKey,
    provider: firstSeed.statement.provider,
    ...(firstSeed.statement.account ? { account: firstSeed.statement.account } : {}),
    variant: firstSeed.statement.variant,
    currency: row.amount.currency,
    date: row.date,
    description: row.description,
    kind: row.kind,
    ...(row.entryType ? { entryType: row.entryType } : {}),
    amount: row.amount,
    row,
    externalIds: unique(
      ordered.map((seed) => seed.externalId).filter((value): value is string => Boolean(value)),
    ),
    evidence: ordered.map((seed) => seed.evidence),
  };
}

function collectEvents(
  reports: readonly AnalysisReport[],
  mode: 'ledger' | 'estimate',
): BaseEvent[] {
  const unique = uniqueReports(reports);
  const seeds: Seed[] = [];

  unique.forEach((report, reportOrder) => {
    report.result.statements.forEach((statement, statementIndex) => {
      const isEstimate = statement.kind === 'estimate';
      if (mode === 'ledger' ? isEstimate : !isEstimate) return;
      const accountKey = statementAccountKey(statement);
      statement.rows.forEach((row, rowIndex) => {
        const externalId = row.externalId?.trim() || undefined;
        seeds.push({
          reportOrder,
          evidence: makeEvidence(report, statementIndex, rowIndex, statement, row),
          row,
          statement,
          accountKey,
          ...(externalId ? { externalId } : {}),
          signature: JSON.stringify([
            accountKey,
            externalId ?? '',
            row.date,
            row.amount.minor,
            row.amount.currency,
            row.kind,
            normalizeText(row.description),
          ]),
        });
      });
    });
  });

  if (mode === 'estimate') {
    return seeds
      .map((seed) => buildBaseEvent(`row:${seed.evidence.id}`, [seed]))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  const withoutId: Seed[] = [];
  const byAccountAndId = new Map<string, Seed[]>();
  for (const seed of seeds) {
    if (!seed.externalId) {
      withoutId.push(seed);
      continue;
    }
    const key = JSON.stringify([seed.accountKey, seed.externalId]);
    const bucket = byAccountAndId.get(key);
    if (bucket) bucket.push(seed);
    else byAccountAndId.set(key, [seed]);
  }

  const baseEvents: BaseEvent[] = [];
  for (const seed of withoutId) {
    baseEvents.push(buildBaseEvent(`row:${seed.evidence.id}`, [seed]));
  }
  for (const bucket of byAccountAndId.values()) {
    const signatures = new Set(bucket.map((seed) => seed.signature));
    if (signatures.size === 1) {
      const first = bucket[0];
      if (!first) continue;
      baseEvents.push(buildBaseEvent(`ext:${first.accountKey}:${first.externalId ?? ''}`, bucket));
    } else {
      // ID sama tetapi rincian bertentangan: jangan menebak, pertahankan tiap bukti.
      for (const seed of bucket) {
        baseEvents.push(buildBaseEvent(`row:${seed.evidence.id}`, [seed]));
      }
    }
  }
  return baseEvents.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** Kejadian dasar dari laporan mutasi (bukan perkiraan pesanan). */
export function collectLedgerBaseEvents(reports: readonly AnalysisReport[]): BaseEvent[] {
  return collectEvents(reports, 'ledger');
}

/** Kejadian dasar dari riwayat pesanan Gojek (perkiraan), tidak pernah ikut deduplikasi. */
export function collectEstimateBaseEvents(reports: readonly AnalysisReport[]): BaseEvent[] {
  return collectEvents(reports, 'estimate');
}

export function dedupeDecisionKey(leftId: string, rightId: string): string {
  const [a, b] = [leftId, rightId].sort();
  return `dup:${JSON.stringify([a, b])}`;
}

export function parseDecisionKey(key: string, prefix: string): [string, string] | null {
  if (!key.startsWith(prefix)) return null;
  try {
    const parsed: unknown = JSON.parse(key.slice(prefix.length));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    ) {
      return [parsed[0], parsed[1]];
    }
  } catch {
    // kunci rusak diabaikan, tidak pernah ditebak
  }
  return null;
}

export function withDedupeDecision(
  rules: Rules,
  key: string,
  decision: DedupeDecision,
  decidedAt: string,
): Rules {
  return {
    ...rules,
    dedupe: { ...(rules.dedupe ?? {}), [key]: { decision, decidedAt } },
  };
}

export function withoutDedupeDecision(rules: Rules, key: string): Rules {
  const next = { ...(rules.dedupe ?? {}) };
  delete next[key];
  return { ...rules, dedupe: next };
}

function otherReportEvidence(a: BaseEvent, b: BaseEvent): boolean {
  const aReports = new Set(a.evidence.map((item) => item.reportKey));
  const bReports = new Set(b.evidence.map((item) => item.reportKey));
  for (const reportKey of aReports) if (!bReports.has(reportKey)) return true;
  for (const reportKey of bReports) if (!aReports.has(reportKey)) return true;
  return false;
}

function candidateList(baseEvents: readonly BaseEvent[]): DuplicateCandidate[] {
  const candidates: DuplicateCandidate[] = [];
  for (let i = 0; i < baseEvents.length; i += 1) {
    const first = baseEvents[i];
    if (!first) continue;
    for (let j = i + 1; j < baseEvents.length; j += 1) {
      const second = baseEvents[j];
      if (!second) continue;
      if (first.accountKey !== second.accountKey) continue;
      if (first.date !== second.date) continue;
      if (
        first.amount.currency !== second.amount.currency ||
        first.amount.minor !== second.amount.minor
      ) {
        continue;
      }
      if (!otherReportEvidence(first, second)) continue;
      const left = first.id <= second.id ? first : second;
      const right = first.id <= second.id ? second : first;
      const id = dedupeDecisionKey(left.id, right.id);
      candidates.push({
        id,
        left,
        right,
        date: left.date,
        amount: left.amount,
        evidenceCount: left.evidence.length + right.evidence.length,
      });
    }
  }
  return candidates.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Math.abs(b.amount.minor) - Math.abs(a.amount.minor) ||
      a.id.localeCompare(b.id),
  );
}

class UnionFind {
  private readonly parent = new Map<string, string>();

  add(id: string): void {
    if (!this.parent.has(id)) this.parent.set(id, id);
  }

  find(id: string): string {
    const parent = this.parent.get(id);
    if (!parent || parent === id) return id;
    const root = this.find(parent);
    this.parent.set(id, root);
    return root;
  }

  union(a: string, b: string): void {
    if (!this.parent.has(a)) this.add(a);
    if (!this.parent.has(b)) this.add(b);
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA === rootB) return;
    const [root, child] = rootA < rootB ? [rootA, rootB] : [rootB, rootA];
    this.parent.set(child, root);
  }
}

function mergeEvidence(events: readonly BaseEvent[]): EvidenceRef[] {
  const seen = new Set<string>();
  const out: EvidenceRef[] = [];
  for (const event of events) {
    for (const evidence of event.evidence) {
      if (seen.has(evidence.id)) continue;
      seen.add(evidence.id);
      out.push(evidence);
    }
  }
  return out;
}

function buildCanonicalEvents(
  baseEvents: readonly BaseEvent[],
  unionFind: UnionFind,
): CanonicalEvent[] {
  const groups = new Map<string, BaseEvent[]>();
  for (const event of baseEvents) {
    const root = unionFind.find(event.id);
    const bucket = groups.get(root);
    if (bucket) bucket.push(event);
    else groups.set(root, [event]);
  }
  const canonical: CanonicalEvent[] = [];
  for (const [root, members] of groups) {
    const first = members[0];
    if (!first) continue;
    const evidence = mergeEvidence(members);
    canonical.push({
      ...first,
      id: root,
      evidence,
      externalIds: unique(members.flatMap((member) => member.externalIds)),
      memberIds: members.map((member) => member.id),
    });
  }
  return canonical.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** Menganalisis kejadian kanonik, kandidat duplikat, keputusan, dan record yatim. */
export function analyzeEvents(reports: readonly AnalysisReport[], rules: Rules): EventsAnalysis {
  const baseEvents = collectLedgerBaseEvents(reports);
  const baseById = new Map(baseEvents.map((event) => [event.id, event]));
  const unionFind = new UnionFind();
  for (const event of baseEvents) unionFind.add(event.id);

  const resolved: ResolvedDedupeDecision[] = [];
  const orphanDecisionKeys: string[] = [];
  const entries = Object.entries(rules.dedupe ?? {}).sort(([a], [b]) => a.localeCompare(b));

  for (const [key, record] of entries) {
    const pair = parseDecisionKey(key, 'dup:');
    if (!pair) continue;
    const left = baseById.get(pair[0]);
    const right = baseById.get(pair[1]);
    if (!left && !right) {
      orphanDecisionKeys.push(key);
      continue;
    }
    if (record.decision === 'merge' && left && right) {
      unionFind.union(left.id, right.id);
    }
    const subject = left ?? right;
    if (!subject) continue;
    const evidence = mergeEvidence(
      [left, right].filter((item): item is BaseEvent => Boolean(item)),
    );
    resolved.push({
      key,
      decision: record.decision,
      decidedAt: record.decidedAt,
      leftId: pair[0],
      rightId: pair[1],
      date: subject.date,
      amount: subject.amount,
      description: subject.description,
      evidenceCount: evidence.length,
      canUndo: Boolean(left && right),
    });
  }

  const events = buildCanonicalEvents(baseEvents, unionFind);
  const candidates = candidateList(baseEvents).filter((candidate) => {
    if (rules.dedupe?.[candidate.id]) return false;
    return unionFind.find(candidate.left.id) !== unionFind.find(candidate.right.id);
  });
  resolved.sort((a, b) => b.decidedAt.localeCompare(a.decidedAt) || a.key.localeCompare(b.key));

  return { events, candidates, resolved, orphanDecisionKeys };
}

export function summarizeEvents(events: readonly CanonicalEvent[]): EventCurrencySummary[] {
  const byCurrency = new Map<CurrencyCode, EventCurrencySummary>();
  for (const event of events) {
    const currency = event.amount.currency;
    const current =
      byCurrency.get(currency) ??
      ({ currency, transactions: 0, debitMinor: 0n, creditMinor: 0n } as EventCurrencySummary);
    current.transactions += 1;
    if (event.amount.minor < 0) current.debitMinor += BigInt(-event.amount.minor);
    else current.creditMinor += BigInt(event.amount.minor);
    byCurrency.set(currency, current);
  }
  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

/** Dampak penghapusan satu laporan pada kejadian kanonik (untuk dialog hapus). */
export function dedupeDeletionImpact(
  analysis: EventsAnalysis,
  reportKey: string,
): { keptEvents: number; removedEvents: number } {
  let keptEvents = 0;
  let removedEvents = 0;
  for (const event of analysis.events) {
    if (!event.evidence.some((evidence) => evidence.reportKey === reportKey)) continue;
    if (event.evidence.some((evidence) => evidence.reportKey !== reportKey)) keptEvents += 1;
    else removedEvents += 1;
  }
  return { keptEvents, removedEvents };
}
