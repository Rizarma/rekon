import { categoryName, countMerchantRuleUsage, projectTagFor } from '../analysis/categories';
import type { CanonicalEvent } from '../analysis/events';
import type { OwnershipAnalysis } from '../analysis/ownership';
import type { Rules } from '../store';

export interface StoredRulesPanelProps {
  rules: Rules;
  ownershipAnalysis: OwnershipAnalysis;
  canonicalEvents?: CanonicalEvent[];
  locked?: boolean;
  onForgetAccount?: (ruleId: string) => void;
  onRemoveMerchantRule?: (ruleId: string) => void;
}

/** Panel "Aturan tersimpan" di Laporan & data. */
export function StoredRulesPanel({
  rules,
  ownershipAnalysis,
  canonicalEvents = [],
  locked = false,
  onForgetAccount,
  onRemoveMerchantRule,
}: StoredRulesPanelProps) {
  const remembered = ownershipAnalysis.rememberedAccounts;
  const merchantRules = rules.merchantRules ?? [];
  const usage = countMerchantRuleUsage(canonicalEvents, rules, ownershipAnalysis);
  const correctionCount = canonicalEvents.filter(
    (event) =>
      ownershipAnalysis.classifications[event.id] === 'expense' &&
      Boolean(rules.categoryCorrections?.[event.id]),
  ).length;
  const projectTaggedCount = canonicalEvents.filter(
    (event) =>
      ownershipAnalysis.classifications[event.id] === 'expense' &&
      Boolean(projectTagFor(rules, event.id)),
  ).length;

  return (
    <section className="stored-rules-panel" aria-labelledby="stored-rules-title">
      <div className="stored-rules-head">
        <h2 id="stored-rules-title" tabIndex={-1}>
          Aturan tersimpan
        </h2>
      </div>
      <div className="stored-rules-section">
        <h3>Rekening tujuan yang diingat ({remembered.length})</h3>
        {remembered.length === 0 ? (
          <p className="missing">Belum ada rekening tujuan yang diingat.</p>
        ) : (
          <ul className="stored-rule-list">
            {remembered.map((rule) => (
              <li key={rule.id} className="stored-rule-row">
                <div>
                  <strong>{rule.label}</strong>
                  <span className="stored-rule-count">
                    {rule.affectedEventIds.length} transfer mengikuti aturan ini
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-ghost stored-rule-action"
                  onClick={() => onForgetAccount?.(rule.id)}
                  disabled={locked || !onForgetAccount}
                  title={locked ? 'Tunggu proses selesai.' : undefined}
                >
                  Lupakan
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="stored-rules-section">
        <h3>Aturan merchant ({merchantRules.length})</h3>
        {merchantRules.length === 0 ? (
          <p className="missing">Belum ada aturan merchant.</p>
        ) : (
          <ul className="stored-rule-list">
            {merchantRules.map((rule) => (
              <li key={rule.id} className="stored-rule-row">
                <div>
                  <strong>
                    {rule.merchantLabel} → {categoryName(rule.categoryId) ?? 'Lainnya'}
                  </strong>
                  <span className="stored-rule-count">
                    {usage[rule.id] ?? 0} transaksi memakai aturan ini
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-ghost stored-rule-action"
                  onClick={() => onRemoveMerchantRule?.(rule.id)}
                  disabled={locked || !onRemoveMerchantRule}
                  title={locked ? 'Tunggu proses selesai.' : undefined}
                >
                  Hapus aturan
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="stored-rules-summary">
        {correctionCount} koreksi transaksi · {projectTaggedCount} transaksi berpenanda proyek
      </p>
    </section>
  );
}
