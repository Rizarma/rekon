import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { money, type ImportResult, type Row, type Statement } from '../src/model';
import {
  StoreError,
  createStore,
  createStoredReport,
  emptyRules,
  hasAnyRule,
  type LocalData,
  type Rules,
  type StoredReport,
} from '../src/store';

function sampleRow(date: string, minor: number, description = 'TRANSFER MASUK'): Row {
  return {
    date,
    description,
    kind: minor >= 0 ? 'credit' : 'debit',
    amount: money(minor),
    pages: [1],
  };
}

function sampleResult(overrides: Partial<ImportResult> = {}): ImportResult {
  const rows = [sampleRow('2026-01-02', 50000000), sampleRow('2026-01-03', -10000000)];
  const statement: Statement = {
    provider: 'BCA',
    variant: 'rekening-tahapan',
    currency: 'IDR',
    period: { months: ['2026-01'], raw: 'JANUARI 2026' },
    openingBalance: money(100000000),
    closingBalance: money(140000000),
    rows,
    warnings: [],
  };
  return {
    fileName: 'contoh-a.pdf',
    status: 'ok',
    statements: [statement],
    warnings: [],
    pageCount: 2,
    fingerprint: 'a'.repeat(64),
    pageFingerprints: ['1'.repeat(64), '2'.repeat(64)],
    ...overrides,
  };
}

function reportA(importedAt = '2026-12-21T07:05:00.000Z'): StoredReport {
  return createStoredReport(sampleResult(), importedAt);
}

function reportB(importedAt = '2026-12-21T07:06:00.000Z'): StoredReport {
  return createStoredReport(
    sampleResult({
      fileName: 'contoh-b.pdf',
      fingerprint: 'b'.repeat(64),
      pageFingerprints: ['3'.repeat(64)],
      pageCount: 1,
    }),
    importedAt,
  );
}

function customRules(): Rules {
  return {
    ...emptyRules(),
    categories: { 'contoh-warung': 'Makan' },
    projectTags: { 'contoh-proyek': 'Proyek A' },
  };
}

function containsBinary(value: unknown): boolean {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Blob) {
    return true;
  }
  if (Array.isArray(value)) return value.some(containsBinary);
  if (value && typeof value === 'object') return Object.values(value).some(containsBinary);
  return false;
}

function rawDump(factory: IDBFactory): Promise<Record<string, unknown[]>> {
  return new Promise((resolve, reject) => {
    const open = factory.open('rekon');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const names = ['reports', 'rules', 'meta'];
      const tx = db.transaction(names, 'readonly');
      const out: Record<string, unknown[]> = {};
      tx.oncomplete = () => {
        db.close();
        resolve(out);
      };
      tx.onabort = () => reject(tx.error);
      for (const name of names) {
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => {
          out[name] = request.result as unknown[];
        };
      }
    };
  });
}

async function withFailingPut(
  failingStore: string,
  action: () => Promise<unknown>,
): Promise<unknown> {
  const proto = IDBObjectStore.prototype as unknown as {
    put: (this: IDBObjectStore, value: unknown, key?: IDBValidKey) => IDBRequest;
  };
  const original = proto.put;
  proto.put = function patchedPut(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if (this.name === failingStore) {
      throw new DOMException('Ruang penyimpanan penuh (simulasi).', 'QuotaExceededError');
    }
    return original.call(this, value, key);
  };
  try {
    return await action();
  } finally {
    proto.put = original;
  }
}

describe('store lokal Rekon', () => {
  it('memuat data kosong dari database baru dengan wadah Rules kosong', async () => {
    const store = createStore(new IDBFactory());

    const data = await store.load();

    expect(data).toEqual({ reports: [], rules: emptyRules() });
    expect(data.lastSavedAt).toBeUndefined();
    expect(hasAnyRule(data.rules)).toBe(false);
  });

  it('menyimpan satu laporan secara atomik beserta metadata lalu memuatnya kembali', async () => {
    const store = createStore(new IDBFactory());
    const report = reportA();

    await store.saveReport(report);
    const data = await store.load();

    expect(data.reports).toEqual([report]);
    expect(data.lastSavedAt).toBe('2026-12-21T07:05:00.000Z');
    expect(data.rules).toEqual(emptyRules());
  });

  it('menambah laporan kedua dan mengganti laporan dengan id sama tanpa duplikasi', async () => {
    const store = createStore(new IDBFactory());
    await store.saveReport(reportA());
    await store.saveReport(reportB());

    const replacement = createStoredReport(
      sampleResult({ fileName: 'contoh-a-baru.pdf' }),
      '2026-12-21T07:07:00.000Z',
    );
    await store.saveReport(replacement);

    const data = await store.load();
    expect(data.reports.map((entry) => entry.id)).toEqual(['b'.repeat(64), 'a'.repeat(64)]);
    expect(data.reports[1]?.fileName).toBe('contoh-a-baru.pdf');
    expect(data.lastSavedAt).toBe('2026-12-21T07:07:00.000Z');
  });

  it('save mengganti seluruh isi termasuk Rules dan metadata, saveRules hanya memperbarui aturan', async () => {
    const store = createStore(new IDBFactory());
    await store.saveReport(reportA());

    const replacement: LocalData = {
      reports: [reportB()],
      rules: customRules(),
      lastSavedAt: '2026-12-21T08:00:00.000Z',
    };
    await store.save(replacement);
    expect(await store.load()).toEqual(replacement);

    const nextRules: Rules = { ...emptyRules(), ownership: { 'contoh-rekening': 'sendiri' } };
    await store.saveRules(nextRules);
    const afterRules = await store.load();
    expect(afterRules.reports).toEqual([reportB()]);
    expect(afterRules.rules).toEqual(nextRules);
    expect(hasAnyRule(afterRules.rules)).toBe(true);
  });

  it('remove(id) menghapus satu laporan tanpa menyentuh laporan lain maupun aturan', async () => {
    const store = createStore(new IDBFactory());
    await store.saveReport(reportA());
    await store.saveReport(reportB());
    await store.saveRules(customRules());

    await store.remove(reportA().id);
    const afterFirst = await store.load();
    expect(afterFirst.reports).toEqual([reportB()]);
    expect(afterFirst.rules).toEqual(customRules());

    await store.remove('tidak-ada');
    expect((await store.load()).reports).toEqual([reportB()]);

    await store.remove(reportB().id);
    const afterSecond = await store.load();
    expect(afterSecond.reports).toEqual([]);
    expect(afterSecond.rules).toEqual(customRules());
  });

  it('remove(all) menghapus laporan, aturan, dan metadata sehingga muat ulang kosong', async () => {
    const factory = new IDBFactory();
    const store = createStore(factory);
    await store.saveReport(reportA());
    await store.saveReport(reportB());
    await store.saveRules(customRules());

    await store.remove('all');

    expect(await store.load()).toEqual({ reports: [], rules: emptyRules() });
    const dump = await rawDump(factory);
    expect(dump.reports).toEqual([]);
    expect(dump.rules).toEqual([]);
    expect(dump.meta).toEqual([]);
  });

  it('QuotaExceededError saat menyimpan laporan baru tidak merusak data lama dan tidak menulis sebagian', async () => {
    const store = createStore(new IDBFactory());
    await store.saveReport(reportA());
    await store.saveRules(customRules());

    let caught: unknown;
    try {
      await withFailingPut('meta', () => store.saveReport(reportB()));
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(StoreError);
    expect(caught).toMatchObject({ code: 'quota' });
    const afterFailure = await store.load();
    expect(afterFailure.reports).toEqual([reportA()]);
    expect(afterFailure.lastSavedAt).toBe('2026-12-21T07:05:00.000Z');
    expect(afterFailure.rules).toEqual(customRules());

    await store.saveReport(reportB());
    const afterRetry = await store.load();
    expect(afterRetry.reports.map((entry) => entry.id)).toEqual(['a'.repeat(64), 'b'.repeat(64)]);
    expect(afterRetry.lastSavedAt).toBe('2026-12-21T07:06:00.000Z');
  });

  it('save yang gagal di tengah transaksi membatalkan seluruh perubahan dan mempertahankan data lama', async () => {
    const store = createStore(new IDBFactory());
    await store.saveReport(reportA());
    await store.saveRules(customRules());

    const brokenResult = {
      ...sampleResult(),
      broken: () => undefined,
    } as unknown as ImportResult;
    const brokenReport: StoredReport = {
      ...reportB(),
      id: 'c'.repeat(64),
      fileName: 'rusak.pdf',
      result: brokenResult,
    };
    const dataWithBroken: LocalData = {
      reports: [reportB(), brokenReport],
      rules: emptyRules(),
      lastSavedAt: '2026-12-21T09:00:00.000Z',
    };

    let caught: unknown;
    try {
      await store.save(dataWithBroken);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(StoreError);
    expect(caught).toMatchObject({ code: 'io' });
    const afterFailure = await store.load();
    expect(afterFailure.reports).toEqual([reportA()]);
    expect(afterFailure.rules).toEqual(customRules());
    expect(afterFailure.lastSavedAt).toBe('2026-12-21T07:05:00.000Z');
  });

  it('melaporkan penyimpanan tidak tersedia saat IndexedDB tidak ada tanpa melempar dari createStore', async () => {
    const store = createStore(null);

    await expect(store.load()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(store.saveReport(reportA())).rejects.toMatchObject({ code: 'unavailable' });
    await expect(store.remove('all')).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('hanya menyimpan hasil ekstraksi teks tanpa byte PDF, ArrayBuffer, atau Blob', async () => {
    const factory = new IDBFactory();
    const store = createStore(factory);
    const report = reportA();
    await store.saveReport(report);

    const dump = await rawDump(factory);
    const serialized = JSON.stringify(dump);
    expect(serialized).not.toContain('%PDF');
    expect(serialized).not.toContain('JVBERi0');
    expect(containsBinary(dump)).toBe(false);
    expect(Object.keys(report)).toEqual([
      'id',
      'fileName',
      'fingerprint',
      'pageFingerprints',
      'pageCount',
      'importedAt',
      'result',
    ]);
    expect(report.fingerprint).toHaveLength(64);
    expect(report.pageFingerprints).toEqual(['1'.repeat(64), '2'.repeat(64)]);

    expect(() =>
      createStoredReport(sampleResult({ fingerprint: undefined }), '2026-12-21T07:05:00.000Z'),
    ).toThrow(StoreError);
  });

  it('hasAnyRule menganggap wadah kosong tidak berisi aturan dan mendeteksi setiap jenis isi', () => {
    expect(hasAnyRule(emptyRules())).toBe(false);
    expect(hasAnyRule({ ...emptyRules(), categories: { a: 'Makan' } })).toBe(true);
    expect(hasAnyRule({ ...emptyRules(), projectTags: { a: 'Proyek' } })).toBe(true);
    expect(hasAnyRule({ ...emptyRules(), ownership: { a: 'sendiri' } })).toBe(true);
    expect(hasAnyRule({ ...emptyRules(), rules: [{ merchant: 'contoh' }] })).toBe(true);
    expect(
      hasAnyRule({
        ...emptyRules(),
        dedupe: { 'dup:["a","b"]': { decision: 'merge', decidedAt: '2026-12-22T01:00:00.000Z' } },
      }),
    ).toBe(true);
    expect(
      hasAnyRule({
        ...emptyRules(),
        matches: {
          'match:["a","b"]': { decision: 'confirmed', decidedAt: '2026-12-22T01:00:00.000Z' },
        },
      }),
    ).toBe(true);
  });

  it('menyimpan keputusan deduplikasi dan pencocokan di Rules lalu memuatnya kembali', async () => {
    const store = createStore(new IDBFactory());
    const rules: Rules = {
      ...emptyRules(),
      dedupe: {
        'dup:["kiri","kanan"]': { decision: 'merge', decidedAt: '2026-12-22T01:00:00.000Z' },
      },
      matches: {
        'match:["gopay","gojek"]': {
          decision: 'confirmed',
          decidedAt: '2026-12-22T01:05:00.000Z',
        },
      },
    };

    await store.saveRules(rules);

    expect((await store.load()).rules).toEqual(rules);
  });

  it('menyimpan keputusan transfer dan rekening tujuan yang diingat di Rules lalu memuatnya kembali', async () => {
    const store = createStore(new IDBFactory());
    const rules: Rules = {
      ...emptyRules(),
      transferDecisions: {
        'baris-transfer-1': {
          decision: 'internal-once',
          decidedAt: '2026-12-22T05:00:00.000Z',
        },
        'baris-transfer-2': {
          decision: 'not-internal',
          decidedAt: '2026-12-22T05:01:00.000Z',
        },
      },
      rememberedAccounts: {
        'acct:REK-CONTOH-02': {
          id: 'acct:REK-CONTOH-02',
          identityKey: 'acct:REK-CONTOH-02',
          label: 'REK-CONTOH-02 A/N REKENING CONTOH B',
          sourceExternalId: 'REK-CONTOH-02',
          createdAt: '2026-12-22T05:02:00.000Z',
        },
      },
    };

    await store.saveRules(rules);

    expect((await store.load()).rules).toEqual(rules);
    expect(
      hasAnyRule({
        ...emptyRules(),
        transferDecisions: rules.transferDecisions,
      }),
    ).toBe(true);
    expect(
      hasAnyRule({
        ...emptyRules(),
        rememberedAccounts: rules.rememberedAccounts,
      }),
    ).toBe(true);
  });

  it('menyimpan koreksi Kategori, aturan merchant, dan registry Penanda proyek di Rules lalu memuatnya kembali', async () => {
    const store = createStore(new IDBFactory());
    const rules: Rules = {
      ...emptyRules(),
      categoryCorrections: { 'baris-a': 'lainnya' },
      merchantRules: [
        {
          id: 'merchant:kedai-contoh',
          merchantKey: 'KEDAI CONTOH',
          merchantLabel: 'Kedai Contoh',
          categoryId: 'makan-minum',
          createdAt: '2026-12-22T09:00:00.000Z',
        },
      ],
      projectTags: { 'baris-a': 'Proyek Contoh A' },
      projectTagNames: ['Proyek Contoh A'],
    };

    await store.saveRules(rules);

    expect((await store.load()).rules).toEqual(rules);
    expect(hasAnyRule({ ...emptyRules(), categoryCorrections: rules.categoryCorrections })).toBe(
      true,
    );
    expect(hasAnyRule({ ...emptyRules(), merchantRules: rules.merchantRules })).toBe(true);
    expect(hasAnyRule({ ...emptyRules(), projectTagNames: rules.projectTagNames })).toBe(true);
  });

  it('memuat Rules versi lama tanpa field dedupe/matches sebagai wadah kosong backward-compatible', async () => {
    const factory = new IDBFactory();
    const store = createStore(factory);
    await store.load();
    await new Promise<void>((resolve, reject) => {
      const open = factory.open('rekon');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('rules', 'readwrite');
        tx.objectStore('rules').put({
          key: 'default',
          value: { version: 1, rules: [], ownership: {}, categories: {}, projectTags: {} },
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => reject(tx.error);
      };
    });

    const loaded = await store.load();
    expect(loaded.rules).toEqual(emptyRules());
  });

  it('memulihkan metadata transferDestination untuk laporan BCA lama di IndexedDB agar aturan VA tetap cocok', async () => {
    const store = createStore(new IDBFactory());
    const legacyBca: StoredReport = {
      id: 'd'.repeat(64),
      fileName: 'contoh-bca-lama.pdf',
      fingerprint: 'd'.repeat(64),
      pageFingerprints: ['1'.repeat(64)],
      importedAt: '2026-12-21T07:07:00.000Z',
      result: {
        fileName: 'contoh-bca-lama.pdf',
        status: 'ok',
        fingerprint: 'd'.repeat(64),
        pageFingerprints: ['1'.repeat(64)],
        pageCount: 1,
        warnings: [],
        statements: [
          {
            provider: 'BCA',
            variant: 'rekening-tahapan',
            currency: 'IDR',
            account: 'Rekening Tahapan •••• 0000',
            rows: [
              {
                date: '2026-01-15',
                description: 'TRSF E-BANKING DB 1501/FTFVA/WS95271 39358/OVO NABUNG 081200000000',
                kind: 'debit',
                amount: money(-10_000_000),
                pages: [1],
              },
              {
                date: '2026-01-16',
                description: 'TRSF E-BANKING CR 1601/FTFVA/WS95271 39358/OVO NABUNG 081200000000',
                kind: 'credit',
                amount: money(10_000_000),
                pages: [1],
              },
            ],
            warnings: [],
          },
        ],
      },
    };
    await store.saveReport(legacyBca);

    const loaded = await store.load();
    const rows = loaded.reports[0]?.result.statements[0]?.rows;
    expect(rows?.[0]?.transferDestination).toEqual({
      kind: 'virtual-account',
      label: '39358/OVO NABUNG 081200000000',
      externalId: 'VA:39358:081200000000',
    });
    expect(rows?.[1]?.transferDestination).toBeUndefined();
  });
});
