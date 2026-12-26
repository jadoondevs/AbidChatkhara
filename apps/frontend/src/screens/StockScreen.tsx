import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useStockConsumptionReport, useStockIntakeReport, useStockOnHand, type DateRange } from '../api/hooks.js';
import { ErrorBanner, Loading, Money } from '../components/ui.tsx';
import { formatGrams } from './PurchasesScreen.tsx';

function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function firstOfMonth(): string {
  const now = new Date();
  return localDay(new Date(now.getFullYear(), now.getMonth(), 1));
}

/**
 * Inventory stock (phase 2): what's on hand right now, and what came in
 * over a chosen period with the money spent on it — the "what came in vs
 * what it cost" view. Stock rises from purchases that carry stock lines;
 * going out (recipes consumed when a bill is paid) is phase 3.
 *
 * Stock on hand is a record, not a limit: a negative figure is shown as a
 * warning, never blocks anything.
 */
export function StockScreen(): JSX.Element {
  const onHand = useStockOnHand();

  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(localDay(new Date()));
  const range: DateRange = { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const intake = useStockIntakeReport(range);
  const consumption = useStockConsumptionReport(range);

  return (
    <div className="col">
      <div>
        <p className="page-kicker">Inventory</p>
        <h1 style={{ margin: 0 }}>Stock</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Stock rises when a <Link to="/expenses?tab=purchases">purchase</Link> records what it brought in. Define what the kitchen buys under{' '}
        <Link to="/config/ingredients">Ingredients</Link> and the recipes under <Link to="/config/recipes">Recipe book</Link>.
      </p>

      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', alignItems: 'start' }}>
        {/* Stock on hand */}
        <div className="card col">
          <h3 style={{ margin: 0 }}>On hand now</h3>
          {onHand.isLoading && <Loading />}
          <ErrorBanner error={onHand.error} />
          {onHand.data && onHand.data.length === 0 && (
            <p className="muted">
              No ingredients yet. Add them under <Link to="/config/ingredients">Ingredients</Link>.
            </p>
          )}
          {onHand.data && onHand.data.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Ingredient</th>
                  <th className="num">On hand</th>
                </tr>
              </thead>
              <tbody>
                {onHand.data.map((line) => (
                  <tr key={line.ingredientId}>
                    <td>
                      {line.ingredientName}
                      {!line.active && <span className="pill" style={{ marginLeft: 8 }}>Retired</span>}
                    </td>
                    <td className="num">
                      {line.grams < 0 ? (
                        <span className="pill warn" title="Negative stock — a warning only, nothing is blocked">
                          {formatGrams(line.grams)}
                        </span>
                      ) : (
                        formatGrams(line.grams)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* What came in */}
        <div className="card col">
          <div className="row" style={{ alignItems: 'baseline' }}>
            <h3 style={{ margin: 0, flex: 1 }}>What came in</h3>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div>
              <label htmlFor="stock-from">From</label>
              <input id="stock-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            </div>
            <div>
              <label htmlFor="stock-to">To</label>
              <input id="stock-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
            </div>
          </div>
          {intake.isLoading && <Loading />}
          <ErrorBanner error={intake.error} />
          {intake.data && (
            <>
              <div className="total-line grand">
                <span>Total spent on stock</span>
                <Money minor={intake.data.totalCostMinor} />
              </div>
              {intake.data.byIngredient.length === 0 ? (
                <p className="muted">No stock recorded as coming in over this period.</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Ingredient</th>
                      <th className="num">Came in</th>
                      <th className="num">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {intake.data.byIngredient.map((line) => (
                      <tr key={line.ingredientId}>
                        <td>{line.ingredientName}</td>
                        <td className="num">{formatGrams(line.grams)}</td>
                        <td className="num">
                          <Money minor={line.costMinor} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>
      </div>

      {/* What went out — the mirror of "what came in", same period */}
      <div className="card col">
        <h3 style={{ margin: 0 }}>What went out ({from || '…'} → {to || '…'})</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          Stock consumed by paid bills over this period, from each dish’s recipe (net of refunds).
        </p>
        {consumption.isLoading && <Loading />}
        <ErrorBanner error={consumption.error} />
        {consumption.data && consumption.data.byIngredient.length === 0 && <p className="muted">No stock recorded as going out over this period.</p>}
        {consumption.data && consumption.data.byIngredient.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Ingredient</th>
                <th className="num">Went out</th>
              </tr>
            </thead>
            <tbody>
              {consumption.data.byIngredient.map((line) => (
                <tr key={line.ingredientId}>
                  <td>{line.ingredientName}</td>
                  <td className="num">{formatGrams(line.grams)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
