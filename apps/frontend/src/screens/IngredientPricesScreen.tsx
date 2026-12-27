import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useIngredientPriceHistory, useIngredientPriceTrends } from '../api/hooks.js';
import type { IngredientPriceTrendLine } from '../api/types.js';
import { ErrorBanner, Loading, Money } from '../components/ui.tsx';
import { formatGrams } from '../components/grams.ts';

/** A short local date, e.g. "27 Dec 2026", from an ISO instant. */
function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Ingredient prices: the latest cost per kilogram for everything bought,
 * the buy before it, and the change between them — so a supplier's
 * creeping prices are easy to catch. Biggest rise first. Click a row to
 * see that ingredient's full buy-by-buy history.
 */
export function IngredientPricesScreen(): JSX.Element {
  const trends = useIngredientPriceTrends();
  const [openId, setOpenId] = useState<number | null>(null);

  return (
    <div className="col">
      <div>
        <p className="page-kicker">Inventory</p>
        <h1 style={{ margin: 0 }}>Ingredient prices</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        What each ingredient costs per kilo now versus the time before, from your <Link to="/expenses">purchases</Link>. Biggest price rise
        first — click a row to see every buy.
      </p>

      <ErrorBanner error={trends.error} />
      {trends.isLoading && <Loading />}

      {trends.data && trends.data.length === 0 && (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            No ingredient purchases recorded yet. Record a purchase with ingredient lines under <Link to="/expenses">Expenses</Link> to track
            prices here.
          </p>
        </div>
      )}

      {trends.data && trends.data.length > 0 && (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th>Ingredient</th>
                <th className="num">Previous /kg</th>
                <th className="num">Latest /kg</th>
                <th className="num">Change</th>
                <th className="num">Last bought</th>
              </tr>
            </thead>
            <tbody>
              {trends.data.map((line) => (
                <PriceRow key={line.ingredientId} line={line} open={openId === line.ingredientId} onToggle={() => setOpenId(openId === line.ingredientId ? null : line.ingredientId)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PriceRow({ line, open, onToggle }: { line: IngredientPriceTrendLine; open: boolean; onToggle: () => void }): JSX.Element {
  const history = useIngredientPriceHistory(open ? line.ingredientId : null);
  const up = line.changePct !== null && line.changePct > 0;
  const down = line.changePct !== null && line.changePct < 0;
  const changeColor = up ? 'var(--danger)' : down ? 'var(--success, #15803d)' : undefined;

  return (
    <>
      <tr onClick={onToggle} style={{ cursor: 'pointer' }}>
        <td>
          {open ? '▾ ' : '▸ '}
          {line.ingredientName}
        </td>
        <td className="num">{line.previousCostPerKgMinor === null ? <span className="muted">—</span> : <Money minor={line.previousCostPerKgMinor} />}</td>
        <td className="num">
          <Money minor={line.latestCostPerKgMinor} />
        </td>
        <td className="num" style={changeColor ? { color: changeColor, fontWeight: 600 } : undefined}>
          {line.changePct === null ? <span className="muted">—</span> : `${up ? '+' : ''}${line.changePct}%`}
        </td>
        <td className="num">{shortDate(line.lastPurchasedAt)}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} style={{ background: 'var(--surface-2, rgba(0,0,0,0.03))' }}>
            {history.isLoading && <Loading />}
            {history.data && (
              <table style={{ margin: 0 }}>
                <thead>
                  <tr>
                    <th>Bought</th>
                    <th className="num">Quantity</th>
                    <th className="num">Cost</th>
                    <th className="num">Per kg</th>
                  </tr>
                </thead>
                <tbody>
                  {history.data.map((p, i) => (
                    <tr key={`${p.at}-${i}`}>
                      <td>{shortDate(p.at)}</td>
                      <td className="num">{formatGrams(p.grams)}</td>
                      <td className="num">
                        <Money minor={p.costMinor} />
                      </td>
                      <td className="num">
                        <Money minor={p.costPerKgMinor} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
