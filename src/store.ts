import { parseBcaTransferDestination } from './adapters/bca';
import type { ImportResult } from './model';

const DB_NAME = 'rekon';
const DB_VERSION = 1;
const STORE_REPORTS = 'reports';
const STORE_RULES = 'rules';
const STORE_META = 'meta';
const RULES_KEY = 'default';
const META_KEY = 'meta';
const RULES_VERSION = 4;

export type DedupeDecision = 'merge' | 'separate';
export type MatchDecision = 'confirmed' | 'separated';
export type TransferOnlyDecision = 'internal-once' | 'not-internal';
export type UntrackedDecision = 'internal-once' | 'not-internal' | 'withdrawal';
export type OwnershipDecision = TransferOnlyDecision | UntrackedDecision;

interface DecisionRecord<Decision extends string> {
  decision: Decision;
  decidedAt: string;
}

type DedupeDecisionRecord = DecisionRecord<DedupeDecision>;
type MatchDecisionRecord = DecisionRecord<MatchDecision>;
type OwnershipDecisionRecord = DecisionRecord<OwnershipDecision>;

export interface RememberedAccountRecord {
  id: string;
  identityKey: string;
  label: string;
  sourceExternalId?: string;
  createdAt: string;
}

export interface MerchantRuleRecord {
  id: string;
  merchantKey: string;
  merchantLabel: string;
  categoryId: string;
  createdAt: string;
}

/** Wadah aturan, koreksi, kepemilikan, kategori, penanda proyek, dan keputusan tinjauan. */
export interface Rules {
  version: number;
  rules: Record<string, unknown>[];
  ownership: Record<string, string>;
  categories: Record<string, string>;
  projectTags: Record<string, string>;
  dedupe: Record<string, DedupeDecisionRecord>;
  matches: Record<string, MatchDecisionRecord>;
  transferDecisions: Record<string, OwnershipDecisionRecord>;
  rememberedAccounts: Record<string, RememberedAccountRecord>;
  categoryCorrections: Record<string, string>;
  merchantRules: MerchantRuleRecord[];
  projectTagNames: string[];
}

/** Satu laporan tersimpan: hanya hasil ekstraksi teks + metadata, tanpa byte PDF. */
export interface StoredReport {
  id: string;
  fileName: string;
  fingerprint: string;
  pageFingerprints: string[];
  pageCount?: number;
  importedAt: string;
  result: ImportResult;
}

/** Isi penyimpanan lokal Rekon di IndexedDB untuk satu alamat situs. */
export interface LocalData {
  reports: StoredReport[];
  rules: Rules;
  lastSavedAt?: string;
}

export type StoreErrorCode = 'unavailable' | 'quota' | 'io';

/** Kesalahan penyimpanan yang bisa dibedakan oleh antarmuka: tidak tersedia, kuota penuh, atau gagal baca/tulis. */
export class StoreError extends Error {
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StoreError';
    this.code = code;
  }
}

export interface RekonStore {
  load(): Promise<LocalData>;
  save(data: LocalData): Promise<void>;
  saveReport(report: StoredReport): Promise<void>;
  saveRules(rules: Rules): Promise<void>;
  remove(id: string | 'all'): Promise<void>;
}

export function emptyRules(): Rules {
  return {
    version: RULES_VERSION,
    rules: [],
    ownership: {},
    categories: {},
    projectTags: {},
    dedupe: {},
    matches: {},
    transferDecisions: {},
    rememberedAccounts: {},
    categoryCorrections: {},
    merchantRules: [],
    projectTagNames: [],
  };
}

function normalizeDecisions<Decision extends string>(
  value: unknown,
  allowed: readonly Decision[],
): Record<string, DecisionRecord<Decision>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, DecisionRecord<Decision>> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const raw = entry as { decision?: unknown; decidedAt?: unknown };
    if (
      typeof raw.decision === 'string' &&
      allowed.includes(raw.decision as Decision) &&
      typeof raw.decidedAt === 'string' &&
      raw.decidedAt.length > 0
    ) {
      out[key] = { decision: raw.decision as Decision, decidedAt: raw.decidedAt };
    }
  }
  return out;
}

function normalizeRememberedAccounts(value: unknown): Record<string, RememberedAccountRecord> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, RememberedAccountRecord> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const raw = entry as Record<string, unknown>;
    if (
      typeof raw.id === 'string' &&
      typeof raw.identityKey === 'string' &&
      typeof raw.label === 'string' &&
      typeof raw.createdAt === 'string'
    ) {
      out[key] = {
        id: raw.id,
        identityKey: raw.identityKey,
        label: raw.label,
        ...(typeof raw.sourceExternalId === 'string'
          ? { sourceExternalId: raw.sourceExternalId }
          : {}),
        createdAt: raw.createdAt,
      };
    }
  }
  return out;
}

function normalizeStringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string' && entry.trim()) out[key] = entry;
  }
  return out;
}

function normalizeMerchantRules(value: unknown): MerchantRuleRecord[] {
  if (!Array.isArray(value)) return [];
  const out: MerchantRuleRecord[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const raw = entry as Record<string, unknown>;
    if (
      typeof raw.id === 'string' &&
      typeof raw.merchantKey === 'string' &&
      typeof raw.merchantLabel === 'string' &&
      typeof raw.categoryId === 'string' &&
      typeof raw.createdAt === 'string'
    ) {
      out.push({
        id: raw.id,
        merchantKey: raw.merchantKey,
        merchantLabel: raw.merchantLabel,
        categoryId: raw.categoryId,
        createdAt: raw.createdAt,
      });
    }
  }
  return out;
}

function normalizeStoredReport(report: StoredReport): StoredReport {
  let statementsChanged = false;
  const statements = report.result.statements.map((statement) => {
    if (statement.provider !== 'BCA') return statement;
    let rowsChanged = false;
    const rows = statement.rows.map((row) => {
      if (row.kind !== 'debit' || row.transferDestination) return row;
      const transferDestination = parseBcaTransferDestination(row.description);
      if (!transferDestination) return row;
      rowsChanged = true;
      return { ...row, transferDestination };
    });
    if (!rowsChanged) return statement;
    statementsChanged = true;
    return { ...statement, rows };
  });
  if (!statementsChanged) return report;
  return {
    ...report,
    result: {
      ...report.result,
      statements,
    },
  };
}

function normalizeRules(value: unknown): Rules {
  if (!value || typeof value !== 'object') return emptyRules();
  const raw = value as Partial<Rules>;
  return {
    version: RULES_VERSION,
    rules: Array.isArray(raw.rules)
      ? raw.rules.filter(
          (entry): entry is Record<string, unknown> =>
            Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
        )
      : [],
    ownership: raw.ownership && typeof raw.ownership === 'object' ? { ...raw.ownership } : {},
    categories: raw.categories && typeof raw.categories === 'object' ? { ...raw.categories } : {},
    projectTags:
      raw.projectTags && typeof raw.projectTags === 'object' ? { ...raw.projectTags } : {},
    dedupe: normalizeDecisions(raw.dedupe, ['merge', 'separate']),
    matches: normalizeDecisions(raw.matches, ['confirmed', 'separated']),
    transferDecisions: normalizeDecisions(raw.transferDecisions, [
      'internal-once',
      'not-internal',
      'withdrawal',
    ]),
    rememberedAccounts: normalizeRememberedAccounts(raw.rememberedAccounts),
    categoryCorrections: normalizeStringMap(raw.categoryCorrections),
    merchantRules: normalizeMerchantRules(raw.merchantRules),
    projectTagNames: Array.isArray(raw.projectTagNames)
      ? [
          ...new Set(
            raw.projectTagNames
              .filter((entry): entry is string => typeof entry === 'string')
              .map((entry) => entry.trim())
              .filter(Boolean),
          ),
        ]
      : [],
  };
}

export function hasAnyRule(rules: Rules): boolean {
  return (
    rules.rules.length > 0 ||
    Object.keys(rules.ownership).length > 0 ||
    Object.keys(rules.categories).length > 0 ||
    Object.keys(rules.projectTags).length > 0 ||
    Object.keys(rules.dedupe ?? {}).length > 0 ||
    Object.keys(rules.matches ?? {}).length > 0 ||
    Object.keys(rules.transferDecisions ?? {}).length > 0 ||
    Object.keys(rules.rememberedAccounts ?? {}).length > 0 ||
    Object.keys(rules.categoryCorrections ?? {}).length > 0 ||
    (rules.merchantRules ?? []).length > 0 ||
    (rules.projectTagNames ?? []).length > 0
  );
}

/** Membentuk catatan laporan tersimpan dari hasil impor. Menolak hasil tanpa sidik isi berkas. */
export function createStoredReport(result: ImportResult, importedAt: string): StoredReport {
  const fingerprint = result.fingerprint;
  if (!fingerprint) {
    throw new StoreError('io', 'Berkas tidak memiliki sidik isi sehingga tidak dapat disimpan.');
  }
  return {
    id: fingerprint,
    fileName: result.fileName,
    fingerprint,
    pageFingerprints: [...(result.pageFingerprints ?? [])],
    ...(result.pageCount === undefined ? {} : { pageCount: result.pageCount }),
    importedAt,
    result,
  };
}

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = (error as { name?: unknown }).name;
    return typeof name === 'string' ? name : '';
  }
  return '';
}

function toStoreError(error: unknown): StoreError {
  if (error instanceof StoreError) return error;
  if (errorName(error) === 'QuotaExceededError') {
    return new StoreError('quota', 'Ruang penyimpanan browser penuh.', { cause: error });
  }
  return new StoreError('io', 'Penyimpanan browser gagal diakses.', { cause: error });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Permintaan IndexedDB gagal tanpa keterangan.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new DOMException('Transaksi penyimpanan dibatalkan.', 'AbortError'));
    tx.onerror = () => {
      // Kesalahan request akan mengabort transaksi; error aslinya muncul lewat tx.onabort.
    };
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(toStoreError(error));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_REPORTS)) {
        db.createObjectStore(STORE_REPORTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_RULES)) {
        db.createObjectStore(STORE_RULES, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      const tx = request.transaction;
      tx?.objectStore(STORE_RULES).put({ key: RULES_KEY, value: emptyRules() });
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(toStoreError(request.error));
    request.onblocked = () =>
      reject(new StoreError('io', 'Penyimpanan browser sedang dipakai jendela lain.'));
  });
}

async function runWriteTx(
  db: IDBDatabase,
  storeNames: string[],
  work: (tx: IDBTransaction) => void,
): Promise<void> {
  let tx: IDBTransaction;
  try {
    tx = db.transaction(storeNames, 'readwrite');
  } catch (error) {
    throw toStoreError(error);
  }
  const done = txDone(tx);
  try {
    work(tx);
    await done;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // Transaksi sudah selesai atau sudah dibatalkan.
    }
    await done.catch(() => undefined);
    throw toStoreError(error);
  }
}

/**
 * Membuat akses penyimpanan lokal Rekon. `factory` dapat diisi IndexedDB
 * pengganti untuk pengujian; `null` menandai penyimpanan tidak tersedia.
 */
export function createStore(factory?: IDBFactory | null): RekonStore {
  const resolvedFactory =
    factory === undefined ? (typeof indexedDB === 'undefined' ? null : indexedDB) : factory;
  let dbPromise: Promise<IDBDatabase> | null = null;

  function getDb(): Promise<IDBDatabase> {
    if (!resolvedFactory) {
      return Promise.reject(
        new StoreError('unavailable', 'Penyimpanan browser tidak tersedia di jendela ini.'),
      );
    }
    if (!dbPromise) {
      dbPromise = openDatabase(resolvedFactory).catch((error: unknown) => {
        dbPromise = null;
        throw error;
      });
    }
    return dbPromise;
  }

  async function load(): Promise<LocalData> {
    const db = await getDb();
    let tx: IDBTransaction;
    try {
      tx = db.transaction([STORE_REPORTS, STORE_RULES, STORE_META], 'readonly');
    } catch (error) {
      throw toStoreError(error);
    }
    const reportsRequest = tx.objectStore(STORE_REPORTS).getAll();
    const rulesRequest = tx.objectStore(STORE_RULES).get(RULES_KEY);
    const metaRequest = tx.objectStore(STORE_META).get(META_KEY);
    const done = txDone(tx);
    try {
      const [reportsRaw, rulesDoc, metaDoc] = await Promise.all([
        requestResult(reportsRequest),
        requestResult(rulesRequest),
        requestResult(metaRequest),
        done,
      ]);
      const reports = (reportsRaw as StoredReport[])
        .map(normalizeStoredReport)
        .sort((a, b) => a.importedAt.localeCompare(b.importedAt) || a.id.localeCompare(b.id));
      const rulesValue = (rulesDoc as { value?: unknown } | undefined)?.value;
      const lastSavedAt = (metaDoc as { lastSavedAt?: unknown } | undefined)?.lastSavedAt;
      return {
        reports,
        rules: normalizeRules(rulesValue),
        ...(typeof lastSavedAt === 'string' ? { lastSavedAt } : {}),
      };
    } catch (error) {
      throw toStoreError(error);
    }
  }

  async function save(data: LocalData): Promise<void> {
    const db = await getDb();
    await runWriteTx(db, [STORE_REPORTS, STORE_RULES, STORE_META], (tx) => {
      const reportsStore = tx.objectStore(STORE_REPORTS);
      reportsStore.clear();
      for (const report of data.reports) reportsStore.put(report);
      tx.objectStore(STORE_RULES).put({ key: RULES_KEY, value: normalizeRules(data.rules) });
      tx.objectStore(STORE_META).put({
        key: META_KEY,
        lastSavedAt: data.lastSavedAt ?? new Date().toISOString(),
      });
    });
  }

  async function saveReport(report: StoredReport): Promise<void> {
    const db = await getDb();
    await runWriteTx(db, [STORE_REPORTS, STORE_META], (tx) => {
      tx.objectStore(STORE_REPORTS).put(report);
      tx.objectStore(STORE_META).put({ key: META_KEY, lastSavedAt: report.importedAt });
    });
  }

  async function saveRules(rules: Rules): Promise<void> {
    const db = await getDb();
    await runWriteTx(db, [STORE_RULES], (tx) => {
      tx.objectStore(STORE_RULES).put({ key: RULES_KEY, value: normalizeRules(rules) });
    });
  }

  async function remove(id: string | 'all'): Promise<void> {
    const db = await getDb();
    if (id === 'all') {
      await runWriteTx(db, [STORE_REPORTS, STORE_RULES, STORE_META], (tx) => {
        tx.objectStore(STORE_REPORTS).clear();
        tx.objectStore(STORE_RULES).clear();
        tx.objectStore(STORE_META).clear();
      });
      return;
    }
    await runWriteTx(db, [STORE_REPORTS, STORE_META], (tx) => {
      tx.objectStore(STORE_REPORTS).delete(id);
      tx.objectStore(STORE_META).put({ key: META_KEY, lastSavedAt: new Date().toISOString() });
    });
  }

  return { load, save, saveReport, saveRules, remove };
}
