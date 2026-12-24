import { countMerchantRuleUsage, projectTagFor } from '../analysis/categories';
import type { CanonicalEvent } from '../analysis/events';
import type { OwnershipAnalysis } from '../analysis/ownership';
import type { Rules } from '../store';
import { categoryLabel } from '../ui/categories';

export interface StoredRulesPanelProps {
  rules: Rules;
  ownershipAnalysis: OwnershipAnalysis;
  canonicalEvents?: CanonicalEvent[];
  locked?: boolean;
  onForgetAccount?: (ruleId: string) => void;
  onRemoveMerchantRule?: (ruleId: string) => void;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** "Saved rules" panel in Transactions → Sources. */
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
    <section className="stored-rules-panel sy-panel" aria-labelledby="stored-rules-title">
      <div className="stored-rules-head">
        <h2 id="stored-rules-title" tabIndex={-1}>
          Saved rules
        </h2>
      </div>
      <div className="stored-rules-section">
        <h3>Remembered destination accounts ({remembered.length})</h3>
        {remembered.length === 0 ? (
          <p className="missing">No remembered destination accounts yet.</p>
        ) : (
          <ul className="stored-rule-list">
            {remembered.map((rule) => (
              <li key={rule.id} className="stored-rule-row">
                <div>
                  <strong>{rule.label}</strong>
                  <span className="stored-rule-count">
                    {plural(rule.affectedEventIds.length, 'transfer')} follow this rule
                  </span>
                </div>
                <button
                  type="button"
                  className="sy-btn sy-btn--small stored-rule-action"
                  onClick={() => onForgetAccount?.(rule.id)}
                  disabled={locked || !onForgetAccount}
                  title={locked ? 'Wait for the current process to finish.' : undefined}
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="stored-rules-section">
        <h3>Merchant rules ({merchantRules.length})</h3>
        {merchantRules.length === 0 ? (
          <p className="missing">No merchant rules yet.</p>
        ) : (
          <ul className="stored-rule-list">
            {merchantRules.map((rule) => (
              <li key={rule.id} className="stored-rule-row">
                <div>
                  <strong>
                    {rule.merchantLabel} → {categoryLabel(rule.categoryId)}
                  </strong>
                  <span className="stored-rule-count">
                    {plural(usage[rule.id] ?? 0, 'transaction')} use this rule
                  </span>
                </div>
                <button
                  type="button"
                  className="sy-btn sy-btn--small stored-rule-action"
                  onClick={() => onRemoveMerchantRule?.(rule.id)}
                  disabled={locked || !onRemoveMerchantRule}
                  title={locked ? 'Wait for the current process to finish.' : undefined}
                >
                  Delete rule
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="stored-rules-summary">
        {plural(correctionCount, 'transaction correction')} ·{' '}
        {plural(projectTaggedCount, 'tagged transaction')}
      </p>
    </section>
  );
}
