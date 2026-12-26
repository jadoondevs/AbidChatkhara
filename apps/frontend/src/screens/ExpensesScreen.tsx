import { useSearchParams } from 'react-router-dom';
import { PurchasesScreen } from './PurchasesScreen.tsx';
import { SalariesScreen } from './SalariesScreen.tsx';
import { UtilitiesScreen } from './UtilitiesScreen.tsx';

/**
 * The Expenses hub: the restaurant's money-out ledgers, one per tab.
 *
 * Purchases and Salaries (and, later, Utility bills) are the same shape — a
 * pure, reversible record of money spent, never netted against sales or the
 * drawer — so they live together here rather than as separate top-nav
 * entries. The hub owns the heading and the tab bar; each child screen
 * renders only its own body.
 */
type Tab = 'purchases' | 'salaries' | 'utilities';

const TABS: { key: Tab; label: string }[] = [
  { key: 'purchases', label: 'Purchases' },
  { key: 'salaries', label: 'Salaries' },
  { key: 'utilities', label: 'Utility bills' },
];

function isTab(value: string | null): value is Tab {
  return value === 'purchases' || value === 'salaries' || value === 'utilities';
}

export function ExpensesScreen(): JSX.Element {
  // The tab lives in the URL (?tab=salaries) so it can be linked to and
  // survives a reload, without a route per tab.
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = isTab(raw) ? raw : 'purchases';
  const active = TABS.find((candidate) => candidate.key === tab) ?? TABS[0]!;

  return (
    <div className="col">
      <div>
        <p className="page-kicker">Money out</p>
        <h1 style={{ margin: 0 }}>{active.label}</h1>
      </div>

      <div className="tabs tabs-underline">
        {TABS.map((candidate) => (
          <button
            key={candidate.key}
            className={candidate.key === tab ? 'active' : ''}
            onClick={() => setParams(candidate.key === 'purchases' ? {} : { tab: candidate.key }, { replace: true })}
          >
            {candidate.label}
          </button>
        ))}
      </div>

      {tab === 'purchases' && <PurchasesScreen />}
      {tab === 'salaries' && <SalariesScreen />}
      {tab === 'utilities' && <UtilitiesScreen />}
    </div>
  );
}
