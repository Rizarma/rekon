import type { CanonicalEvent } from '../analysis/events';
import type { OwnershipAnalysis } from '../analysis/ownership';
import type { Rules } from '../store';

export interface StoredRulesPanelProps {
  rules: Rules;
  ownershipAnalysis: OwnershipAnalysis;
  canonicalEvents?: CanonicalEvent[];
  locked?: boolean;
  onForgetAccount?: (ruleId: string) => void;
}

/** Panel "Aturan tersimpan" di Laporan & data. */
export function StoredRulesPanel({
  ownershipAnalysis,
  locked = false,
  onForgetAccount,
}: StoredRulesPanelProps) {
  const remembered = ownershipAnalysis.rememberedAccounts;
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
    </section>
  );
}
