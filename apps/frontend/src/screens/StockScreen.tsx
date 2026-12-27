import { format, paisa, type Paisa } from '@pos/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useRecordStockAdjustment,
  useRecordStockCount,
  useRecordStockReceipt,
  useRecordWastage,
  useStockConsumptionReport,
  useStockIntakeReport,
  useStockLedger,
  useStockOnHand,
  useStockValuation,
  useStockVarianceReport,
  useReorderReport,
  type DateRange,
} from '../api/hooks.js';
import type { StockOnHandLine } from '../api/types.js';
import { ErrorBanner, Loading, Money, MoneyInput } from '../components/ui.tsx';
import { formatGrams } from '../components/grams.ts';

function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function firstOfMonth(): string {
  const now = new Date();
  return localDay(new Date(now.getFullYear(), now.getMonth(), 1));
}

/** Grams from a quantity string + unit, or null when not a positive number. */
function parseGrams(qty: string, unit: 'kg' | 'g'): number | null {
  if (!/^\d*\.?\d+$/.test(qty)) return null;
  const n = Number(qty);
  if (!(n > 0)) return null;
  const grams = unit === 'kg' ? Math.round(n * 1000) : Math.round(n);
  return grams > 0 ? grams : null;
}

/** A readable label for a movement's reason. */
function reasonLabel(reason: string): string {
  switch (reason) {
    case 'purchase':
      return 'Received';
    case 'purchase_void':
      return 'Receipt reversed';
    case 'consumption':
      return 'Sold (recipe)';
    case 'consumption_void':
      return 'Refund returned';
    case 'count':
      return 'Count';
    case 'wastage':
      return 'Wastage';
    case 'adjustment':
      return 'Adjustment';
    default:
      return reason;
  }
}

/**
 * Inventory stock. Phase 2 showed what's on hand and what came in; phase 3
 * added what went out; phase 4 adds manual control — set a count or opening
 * balance, record wastage, make an adjustment — plus each ingredient's
 * movement history and a wastage/adjustments report.
 *
 * Stock on hand is a record, not a limit: a negative figure is shown as a
 * warning, never blocks anything.
 */
export function StockScreen(): JSX.Element {
  const onHand = useStockOnHand();
  const valuation = useStockValuation();
  const valueByIngredient = new Map((valuation.data?.byIngredient ?? []).map((l) => [l.ingredientId, l]));
  const [manageId, setManageId] = useState<number | null>(null);

  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(localDay(new Date()));
  const range: DateRange = { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const intake = useStockIntakeReport(range);
  const consumption = useStockConsumptionReport(range);
  const variance = useStockVarianceReport(range);
  const reorder = useReorderReport();

  const managed = onHand.data?.find((l) => l.ingredientId === manageId) ?? null;
  const lowLines = (onHand.data ?? []).filter((l) => l.low);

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

      {lowLines.length > 0 && (
        <div className="card col" style={{ borderColor: 'var(--danger)' }}>
          <h3 style={{ margin: 0 }}>
            Running low <span className="pill warn">{lowLines.length}</span>
          </h3>
          <p className="muted" style={{ marginTop: 0 }}>
            At or below the reorder level set under <Link to="/config/ingredients">Ingredients</Link>. A prompt to buy — nothing is blocked.
          </p>
          <table>
            <thead>
              <tr>
                <th>Ingredient</th>
                <th className="num">On hand</th>
                <th className="num">Reorder at</th>
              </tr>
            </thead>
            <tbody>
              {lowLines.map((line) => (
                <tr key={line.ingredientId}>
                  <td>{line.ingredientName}</td>
                  <td className="num">
                    <span className="pill warn">{formatGrams(line.grams)}</span>
                  </td>
                  <td className="num">{formatGrams(line.parGrams)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Suggested order — how much to buy, and the estimated spend */}
      {reorder.data && reorder.data.byIngredient.length > 0 && (
        <div className="card col">
          <h3 style={{ margin: 0 }}>Suggested order</h3>
          <p className="muted" style={{ marginTop: 0 }}>
            Buy these back up to their reorder level. Usage and cover are from the last {reorder.data.lookbackDays} days; cost is estimated at
            average price.
          </p>
          <div className="total-line grand">
            <span>Estimated spend</span>
            <Money minor={reorder.data.totalEstimatedCostMinor} />
          </div>
          <table>
            <thead>
              <tr>
                <th>Ingredient</th>
                <th className="num">On hand</th>
                <th className="num">Buy</th>
                <th className="num">Uses/day</th>
                <th className="num">Days left</th>
                <th className="num">Est. cost</th>
              </tr>
            </thead>
            <tbody>
              {reorder.data.byIngredient.map((line) => (
                <tr key={line.ingredientId}>
                  <td>{line.ingredientName}</td>
                  <td className="num">{formatGrams(line.onHandGrams)}</td>
                  <td className="num">
                    <strong>{formatGrams(line.suggestedGrams)}</strong>
                  </td>
                  <td className="num">{line.dailyUsageGrams > 0 ? formatGrams(line.dailyUsageGrams) : <span className="muted">—</span>}</td>
                  <td className="num" style={line.daysCover !== null && line.daysCover <= 2 ? { color: 'var(--danger)', fontWeight: 600 } : undefined}>
                    {line.daysCover === null ? <span className="muted">—</span> : `${line.daysCover}d`}
                  </td>
                  <td className="num">{line.estimatedCostMinor === 0 ? <span className="muted">—</span> : <Money minor={line.estimatedCostMinor} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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
                  <th className="num">Value</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {onHand.data.map((line) => {
                  const value = valueByIngredient.get(line.ingredientId);
                  return (
                    <tr key={line.ingredientId}>
                      <td>
                        {line.ingredientName}
                        {line.low && <span className="pill warn" style={{ marginLeft: 8 }} title={`Reorder at ${formatGrams(line.parGrams)}`}>Low</span>}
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
                      <td className="num" title={value && value.avgCostPerKgMinor > 0 ? `avg cost ${format(value.avgCostPerKgMinor)} /kg` : 'No purchase cost on record'}>
                        {value && value.valueMinor > 0 ? <Money minor={value.valueMinor} /> : <span className="muted">—</span>}
                      </td>
                      <td className="num">
                        <button className="ghost" onClick={() => setManageId(manageId === line.ingredientId ? null : line.ingredientId)}>
                          {manageId === line.ingredientId ? 'Close' : 'Manage'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {valuation.data && valuation.data.totalMinor > 0 && (
            <div className="total-line grand">
              <span>Stock value (at avg cost)</span>
              <Money minor={valuation.data.totalMinor} />
            </div>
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

      {/* Manage one ingredient: count / wastage / adjust + its history */}
      {managed && <StockManagePanel key={managed.ingredientId} line={managed} />}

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

      {/* Stock variance — the cost of loss over the same period */}
      <div className="card col">
        <h3 style={{ margin: 0 }}>Stock variance ({from || '…'} → {to || '…'})</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          What loss and discrepancy cost over this period, valued at average cost. Count shrinkage is stock a physical count found missing;
          wastage is written off; adjustment is a manual correction. A negative total is a net loss.
        </p>
        {variance.isLoading && <Loading />}
        <ErrorBanner error={variance.error} />
        {variance.data && variance.data.byIngredient.length === 0 && <p className="muted">No wastage, counts or adjustments recorded over this period.</p>}
        {variance.data && variance.data.byIngredient.length > 0 && (
          <>
            <div className="total-line grand" style={variance.data.totalNetValueMinor < 0 ? { color: 'var(--danger)' } : undefined}>
              <span>Net {variance.data.totalNetValueMinor < 0 ? 'loss' : 'variance'}</span>
              <Money minor={variance.data.totalNetValueMinor} />
            </div>
            <table>
              <thead>
                <tr>
                  <th>Ingredient</th>
                  <th className="num">Count</th>
                  <th className="num">Wastage</th>
                  <th className="num">Adjustment</th>
                  <th className="num">Net</th>
                </tr>
              </thead>
              <tbody>
                {variance.data.byIngredient.map((line) => (
                  <tr key={line.ingredientId}>
                    <td>{line.ingredientName}</td>
                    <td className="num">{line.countValueMinor === 0 ? <span className="muted">—</span> : <Money minor={line.countValueMinor} />}</td>
                    <td className="num">{line.wastageValueMinor === 0 ? <span className="muted">—</span> : <Money minor={line.wastageValueMinor} />}</td>
                    <td className="num">{line.adjustmentValueMinor === 0 ? <span className="muted">—</span> : <Money minor={line.adjustmentValueMinor} />}</td>
                    <td className="num" style={line.netValueMinor < 0 ? { color: 'var(--danger)', fontWeight: 600 } : undefined}>
                      <Money minor={line.netValueMinor} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}

/** Count / wastage / adjust an ingredient, with its recent movement history. */
function StockManagePanel({ line }: { line: StockOnHandLine }): JSX.Element {
  const count = useRecordStockCount();
  const wastage = useRecordWastage();
  const adjust = useRecordStockAdjustment();
  const receive = useRecordStockReceipt();
  const ledger = useStockLedger(line.ingredientId);

  const [recvQty, setRecvQty] = useState('');
  const [recvUnit, setRecvUnit] = useState<'kg' | 'g'>('kg');
  const [recvCost, setRecvCost] = useState<Paisa>(paisa(0));
  const [countQty, setCountQty] = useState('');
  const [countUnit, setCountUnit] = useState<'kg' | 'g'>('kg');
  const [wasteQty, setWasteQty] = useState('');
  const [wasteUnit, setWasteUnit] = useState<'kg' | 'g'>('g');
  const [adjQty, setAdjQty] = useState('');
  const [adjUnit, setAdjUnit] = useState<'kg' | 'g'>('g');
  const [adjDir, setAdjDir] = useState<'add' | 'remove'>('remove');
  const [note, setNote] = useState('');

  const recvGrams = parseGrams(recvQty, recvUnit);
  const countGrams = parseGrams(countQty, countUnit) ?? (countQty.trim() === '0' ? 0 : null);
  const wasteGrams = parseGrams(wasteQty, wasteUnit);
  const adjGrams = parseGrams(adjQty, adjUnit);

  const trimmedNote = () => (note.trim() ? { note: note.trim() } : {});
  const clear = () => {
    setRecvQty('');
    setRecvCost(paisa(0));
    setCountQty('');
    setWasteQty('');
    setAdjQty('');
    setNote('');
  };

  const anyError = receive.error ?? count.error ?? wastage.error ?? adjust.error;

  return (
    <div className="card col">
      <div className="row" style={{ alignItems: 'baseline' }}>
        <h3 style={{ margin: 0, flex: 1 }}>Manage {line.ingredientName}</h3>
        <strong>{formatGrams(line.grams)} on hand</strong>
      </div>
      <ErrorBanner error={anyError} />

      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12, alignItems: 'start' }}>
        {/* Receive stock (with cost) */}
        <div className="col" style={{ gap: 6 }}>
          <label style={{ marginBottom: 0 }}>Receive stock</label>
          <p className="muted" style={{ margin: 0 }}>Bought-in stock: how much came in and what it cost.</p>
          <div className="row" style={{ gap: 6 }}>
            <input aria-label="Received quantity" inputMode="decimal" placeholder="Qty" value={recvQty} onChange={(e) => setRecvQty(e.target.value.replace(/[^\d.]/g, ''))} />
            <select aria-label="Received unit" value={recvUnit} onChange={(e) => setRecvUnit(e.target.value as 'kg' | 'g')}>
              <option value="kg">kg</option>
              <option value="g">g</option>
            </select>
          </div>
          <label htmlFor={`recv-cost-${line.ingredientId}`} style={{ marginBottom: 0, fontSize: '0.85rem' }}>Cost paid</label>
          <MoneyInput id={`recv-cost-${line.ingredientId}`} valueMinor={recvCost} onChange={setRecvCost} />
          <button
            className="ghost"
            disabled={recvGrams === null || receive.isPending}
            onClick={() =>
              recvGrams !== null &&
              receive.mutate({ ingredientId: line.ingredientId, grams: recvGrams, costMinor: recvCost, ...trimmedNote() }, { onSuccess: clear })
            }
          >
            Receive stock
          </button>
        </div>

        {/* Count / opening balance */}
        <div className="col" style={{ gap: 6 }}>
          <label style={{ marginBottom: 0 }}>Set count (opening / stock-take)</label>
          <p className="muted" style={{ margin: 0 }}>The actual amount on hand now; the difference is recorded.</p>
          <div className="row" style={{ gap: 6 }}>
            <input aria-label="Counted quantity" inputMode="decimal" placeholder="Qty" value={countQty} onChange={(e) => setCountQty(e.target.value.replace(/[^\d.]/g, ''))} />
            <select aria-label="Counted unit" value={countUnit} onChange={(e) => setCountUnit(e.target.value as 'kg' | 'g')}>
              <option value="kg">kg</option>
              <option value="g">g</option>
            </select>
          </div>
          <button
            className="ghost"
            disabled={countGrams === null || count.isPending}
            onClick={() => countGrams !== null && count.mutate({ ingredientId: line.ingredientId, countedGrams: countGrams, ...trimmedNote() }, { onSuccess: clear })}
          >
            Set count
          </button>
        </div>

        {/* Wastage */}
        <div className="col" style={{ gap: 6 }}>
          <label style={{ marginBottom: 0 }}>Wastage</label>
          <p className="muted" style={{ margin: 0 }}>Spoiled, dropped or burnt — removed from stock.</p>
          <div className="row" style={{ gap: 6 }}>
            <input aria-label="Wastage quantity" inputMode="decimal" placeholder="Qty" value={wasteQty} onChange={(e) => setWasteQty(e.target.value.replace(/[^\d.]/g, ''))} />
            <select aria-label="Wastage unit" value={wasteUnit} onChange={(e) => setWasteUnit(e.target.value as 'kg' | 'g')}>
              <option value="kg">kg</option>
              <option value="g">g</option>
            </select>
          </div>
          <button
            className="ghost"
            disabled={wasteGrams === null || wastage.isPending}
            onClick={() => wasteGrams !== null && wastage.mutate({ ingredientId: line.ingredientId, grams: wasteGrams, ...trimmedNote() }, { onSuccess: clear })}
          >
            Record wastage
          </button>
        </div>

        {/* Free adjustment */}
        <div className="col" style={{ gap: 6 }}>
          <label style={{ marginBottom: 0 }}>Adjust</label>
          <p className="muted" style={{ margin: 0 }}>A correction that’s neither a count nor wastage.</p>
          <div className="row" style={{ gap: 6 }}>
            <select aria-label="Adjust direction" value={adjDir} onChange={(e) => setAdjDir(e.target.value as 'add' | 'remove')}>
              <option value="remove">Remove</option>
              <option value="add">Add</option>
            </select>
            <input aria-label="Adjust quantity" inputMode="decimal" placeholder="Qty" value={adjQty} onChange={(e) => setAdjQty(e.target.value.replace(/[^\d.]/g, ''))} />
            <select aria-label="Adjust unit" value={adjUnit} onChange={(e) => setAdjUnit(e.target.value as 'kg' | 'g')}>
              <option value="kg">kg</option>
              <option value="g">g</option>
            </select>
          </div>
          <button
            className="ghost"
            disabled={adjGrams === null || adjust.isPending}
            onClick={() =>
              adjGrams !== null &&
              adjust.mutate({ ingredientId: line.ingredientId, grams: adjDir === 'remove' ? -adjGrams : adjGrams, ...trimmedNote() }, { onSuccess: clear })
            }
          >
            Apply adjustment
          </button>
        </div>
      </div>

      <div>
        <label htmlFor="stock-note">Note (optional, applies to the next action)</label>
        <input id="stock-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      <h4 style={{ marginBottom: 4 }}>Recent movements</h4>
      {ledger.isLoading && <Loading />}
      <ErrorBanner error={ledger.error} />
      {ledger.data && ledger.data.length === 0 && <p className="muted">No movements yet.</p>}
      {ledger.data && ledger.data.length > 0 && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th className="num">Change</th>
                <th>Note</th>
                <th>By</th>
              </tr>
            </thead>
            <tbody>
              {ledger.data.map((move) => (
                <tr key={move.id}>
                  <td>{new Date(move.createdAt).toLocaleString()}</td>
                  <td>{reasonLabel(move.reason)}</td>
                  <td className="num">
                    {move.grams > 0 ? '+' : ''}
                    {formatGrams(move.grams)}
                  </td>
                  <td>{move.note ?? <span className="muted">—</span>}</td>
                  <td>{move.createdByName ?? <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
