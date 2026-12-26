import { paisa, sub, sum, type Paisa } from '@pos/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useCreatePurchase,
  useIngredients,
  useOpenShift,
  usePurchaseReport,
  usePurchaseSources,
  useVoidPurchase,
  useZReport,
  type PurchaseOtherLineInput,
  type PurchaseStockLineInput,
} from '../api/hooks.js';
import type { Purchase, PurchaseReport } from '../api/types.js';
import { PurchaseBySource } from '../components/PurchaseSummary.tsx';
import { useScope } from '../components/ScopePicker.tsx';
import { ErrorBanner, Loading, Money, MoneyInput } from '../components/ui.tsx';

/** One draft ingredient line in the purchase form, before it is submitted. */
interface DraftStockLine {
  key: number;
  ingredientId: number | '';
  qty: string;
  unit: 'kg' | 'g';
  costMinor: Paisa;
  costValid: boolean;
}

/** One draft non-stock ("other") line in the purchase form. */
interface DraftOtherLine {
  key: number;
  description: string;
  amountMinor: Paisa;
  amountValid: boolean;
}

/** Grams for a draft line, or null when the quantity isn't a positive
 * number. Kilograms are allowed as decimals (1.5 kg → 1500 g). */
function draftGrams(line: DraftStockLine): number | null {
  if (!/^\d*\.?\d+$/.test(line.qty)) return null;
  const n = Number(line.qty);
  if (!(n > 0)) return null;
  const grams = line.unit === 'kg' ? Math.round(n * 1000) : Math.round(n);
  return grams > 0 ? grams : null;
}

/** Show grams as kg when it's a whole or large amount, else grams. */
export function formatGrams(grams: number): string {
  if (grams === 0) return '0 g';
  if (Math.abs(grams) >= 1000) return `${(grams / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 })} kg`;
  return `${grams.toLocaleString()} g`;
}

/**
 * The purchase ledger — what the restaurant bought, for how much, and paid
 * from where. Ingredient-first: each purchase is a set of ingredient lines
 * (ingredient + quantity + price, which raise inventory stock) and/or
 * "other" lines (a named non-stock spend — gas, packaging, repairs — money
 * only). The amount is the lines added up. No partner or category is asked
 * for.
 *
 * A pure record: nothing here is subtracted from sales or the cash drawer.
 * New purchases record against the open shift when there is one (so a
 * shift's purchases are correct across midnight, like its orders); with no
 * shift open they still record, filed under today's date. The list below is
 * scoped by the shift/date picker, exactly like Reports.
 */
export function PurchasesScreen(): JSX.Element {
  const openShift = useOpenShift();
  const sources = usePurchaseSources();
  const ingredients = useIngredients();

  const create = useCreatePurchase();

  const [sourceId, setSourceId] = useState<number | ''>('');
  const [note, setNote] = useState('');

  const nextKey = useRef(1);
  const [stockLines, setStockLines] = useState<DraftStockLine[]>([]);
  const addStockLine = () => setStockLines((lines) => [...lines, { key: nextKey.current++, ingredientId: '', qty: '', unit: 'kg', costMinor: paisa(0), costValid: true }]);
  const updateStockLine = (key: number, patch: Partial<DraftStockLine>) => setStockLines((lines) => lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeStockLine = (key: number) => setStockLines((lines) => lines.filter((l) => l.key !== key));

  const [otherLines, setOtherLines] = useState<DraftOtherLine[]>([]);
  const addOtherLine = () => setOtherLines((lines) => [...lines, { key: nextKey.current++, description: '', amountMinor: paisa(0), amountValid: true }]);
  const updateOtherLine = (key: number, patch: Partial<DraftOtherLine>) => setOtherLines((lines) => lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeOtherLine = (key: number) => setOtherLines((lines) => lines.filter((l) => l.key !== key));

  // Pre-select the first "paid from" source (the owner puts Cash drawer
  // first). Only fills an empty field, so it never fights a deliberate pick.
  useEffect(() => {
    if (sourceId === '' && (sources.data?.length ?? 0) > 0) setSourceId(sources.data![0]!.id);
  }, [sources.data, sourceId]);

  // The ledger shown below is scoped by the shift/date picker — defaulting
  // to the open shift, exactly like the Reports section.
  const scope = useScope(openShift.data?.id ?? null);
  const report = usePurchaseReport(scope.range);
  // Only an open shift has an expected-cash figure to subtract drawer
  // purchases from, so the drawer block shows only when the open shift is
  // the scope in view.
  const viewingOpenShift = openShift.data !== null && openShift.data !== undefined && scope.shiftId === openShift.data.id;
  const zReport = useZReport(viewingOpenShift ? openShift.data!.id : null);

  // An ingredient line counts once it names an ingredient; a started line
  // must be valid (good quantity, valid cost) and each ingredient once.
  const startedStock = stockLines.filter((l) => l.ingredientId !== '');
  const builtStockLines: PurchaseStockLineInput[] = startedStock
    .map((l) => ({ ingredientId: Number(l.ingredientId), grams: draftGrams(l), costMinor: l.costMinor, costValid: l.costValid }))
    .filter((l): l is { ingredientId: number; grams: number; costMinor: Paisa; costValid: boolean } => l.grams !== null && l.costValid && l.costMinor > 0)
    .map(({ ingredientId, grams, costMinor }) => ({ ingredientId, grams, costMinor }));
  const duplicateIngredient = new Set(builtStockLines.map((l) => l.ingredientId)).size !== builtStockLines.length;
  const stockLinesValid = builtStockLines.length === startedStock.length && !duplicateIngredient;

  // An other line counts once it has a description; a started one must have
  // a valid amount greater than zero.
  const startedOther = otherLines.filter((l) => l.description.trim() !== '');
  const builtOtherLines: PurchaseOtherLineInput[] = startedOther
    .filter((l) => l.amountValid && l.amountMinor > 0)
    .map((l) => ({ description: l.description.trim(), amountMinor: l.amountMinor }));
  const otherLinesValid = builtOtherLines.length === startedOther.length;

  const totalPreview = sum([...builtStockLines.map((l) => l.costMinor), ...builtOtherLines.map((l) => l.amountMinor)]);
  const lineCount = builtStockLines.length + builtOtherLines.length;

  const canCreate = sourceId !== '' && lineCount > 0 && totalPreview > 0 && stockLinesValid && otherLinesValid;

  const submit = () => {
    if (!canCreate || create.isPending) return;
    create.mutate(
      {
        // canCreate guarantees a source is selected, so always send it.
        sourceId: Number(sourceId),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(builtStockLines.length > 0 ? { stockLines: builtStockLines } : {}),
        ...(builtOtherLines.length > 0 ? { otherLines: builtOtherLines } : {}),
      },
      {
        onSuccess: () => {
          // Keep the source — purchases come in runs — but clear the lines
          // and note for the next entry.
          setStockLines([]);
          setOtherLines([]);
          setNote('');
        },
      },
    );
  };

  const noSources = !sources.isLoading && (sources.data ?? []).length === 0;
  const noIngredients = (ingredients.data?.length ?? 0) === 0;

  return (
    <div className="col">
      {/* No page title here — the Expenses hub that hosts this screen
          provides the heading and the tab bar. */}
      <p className="muted" style={{ marginTop: 0 }}>
        {openShift.data ? (
          <>
            Recording to the open shift <strong>#{openShift.data.id}</strong>.
          </>
        ) : (
          <>No shift open — purchases are recorded under today’s date.</>
        )}{' '}
        A record only — nothing here is taken off your sales or the drawer.
      </p>

      <ErrorBanner error={create.error} />

      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', alignItems: 'start' }}>
        {/* Entry form */}
        <div className="card col">
          <h3 style={{ margin: 0 }}>Add a purchase</h3>

          {noSources && (
            <p className="muted">
              No “paid from” sources yet. Add them (start with Cash drawer) under{' '}
              <Link to="/config/purchase-sources">Settings → Paid-from sources</Link> first.
            </p>
          )}

          <div>
            <label htmlFor="purchase-source">Mode of payment (paid from)</label>
            <select id="purchase-source" value={sourceId} onChange={(event) => setSourceId(event.target.value === '' ? '' : Number(event.target.value))}>
              <option value="">Select a source…</option>
              {sources.data?.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
          </div>

          {/* Ingredient lines — these raise inventory stock. */}
          <div className="col" style={{ gap: 6 }}>
            <label style={{ marginBottom: 0 }}>Ingredients bought</label>
            <p className="muted" style={{ margin: 0 }}>
              Pick an ingredient, its quantity, and what it cost. Each one raises that ingredient’s stock.
            </p>

            {stockLines.map((line) => {
              const alreadyChosen = new Set(stockLines.filter((l) => l.key !== line.key && l.ingredientId !== '').map((l) => Number(l.ingredientId)));
              return (
                <div key={line.key} className="row" style={{ gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 150 }}>
                    <select
                      aria-label="Ingredient"
                      value={line.ingredientId}
                      onChange={(event) => updateStockLine(line.key, { ingredientId: event.target.value === '' ? '' : Number(event.target.value) })}
                    >
                      <option value="">Ingredient…</option>
                      {ingredients.data
                        ?.filter((ingredient) => !alreadyChosen.has(ingredient.id))
                        .map((ingredient) => (
                          <option key={ingredient.id} value={ingredient.id}>
                            {ingredient.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div style={{ width: 80 }}>
                    <input
                      aria-label="Quantity"
                      inputMode="decimal"
                      placeholder="Qty"
                      value={line.qty}
                      onChange={(event) => updateStockLine(line.key, { qty: event.target.value.replace(/[^\d.]/g, '') })}
                    />
                  </div>
                  <div style={{ width: 64 }}>
                    <select aria-label="Unit" value={line.unit} onChange={(event) => updateStockLine(line.key, { unit: event.target.value as 'kg' | 'g' })}>
                      <option value="kg">kg</option>
                      <option value="g">g</option>
                    </select>
                  </div>
                  <div style={{ width: 120 }}>
                    <MoneyInput
                      valueMinor={line.costMinor}
                      onChange={(value) => updateStockLine(line.key, { costMinor: value })}
                      onValidityChange={(valid) => updateStockLine(line.key, { costValid: valid })}
                    />
                  </div>
                  <button className="ghost" aria-label="Remove line" onClick={() => removeStockLine(line.key)}>
                    ✕
                  </button>
                </div>
              );
            })}

            {duplicateIngredient && <p className="muted" style={{ margin: 0, color: 'var(--danger)' }}>The same ingredient is listed twice.</p>}

            {noIngredients ? (
              <p className="muted" style={{ margin: 0 }}>
                No ingredients yet — add them under <Link to="/config/ingredients">Setup → Ingredients</Link> to record stock here.
              </p>
            ) : (
              <button className="ghost" style={{ alignSelf: 'flex-start' }} onClick={addStockLine}>
                + Add ingredient
              </button>
            )}
          </div>

          {/* Other (non-stock) lines — money only, no inventory. */}
          <div className="col" style={{ gap: 6 }}>
            <label style={{ marginBottom: 0 }}>Other (non-stock)</label>
            <p className="muted" style={{ margin: 0 }}>
              Anything with no ingredient — gas, packaging, repairs. Recorded as spend only; it doesn’t touch inventory.
            </p>

            {otherLines.map((line) => (
              <div key={line.key} className="row" style={{ gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 150 }}>
                  <input
                    aria-label="What was bought"
                    maxLength={200}
                    placeholder="e.g. Gas cylinder"
                    value={line.description}
                    onChange={(event) => updateOtherLine(line.key, { description: event.target.value })}
                  />
                </div>
                <div style={{ width: 120 }}>
                  <MoneyInput
                    valueMinor={line.amountMinor}
                    onChange={(value) => updateOtherLine(line.key, { amountMinor: value })}
                    onValidityChange={(valid) => updateOtherLine(line.key, { amountValid: valid })}
                  />
                </div>
                <button className="ghost" aria-label="Remove line" onClick={() => removeOtherLine(line.key)}>
                  ✕
                </button>
              </div>
            ))}

            <button className="ghost" style={{ alignSelf: 'flex-start' }} onClick={addOtherLine}>
              + Add other item
            </button>
          </div>

          <div>
            <label htmlFor="purchase-note">Note (optional)</label>
            <input id="purchase-note" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>

          <div className="total-line grand">
            <span>Total</span>
            <Money minor={totalPreview} />
          </div>

          <button className="primary big" disabled={!canCreate || create.isPending} onClick={submit}>
            {create.isPending ? 'Saving…' : 'Add purchase'}
          </button>
        </div>

        {/* Running totals for the scope shown */}
        <div className="card col">
          <h3 style={{ margin: 0 }}>{scope.label}</h3>
          {report.isLoading && <Loading />}
          {report.data && (
            <>
              <div className="total-line grand">
                <span>Total purchases</span>
                <Money minor={report.data.totalMinor} />
              </div>
              <p className="muted" style={{ marginTop: 0 }}>
                {report.data.count} {report.data.count === 1 ? 'purchase' : 'purchases'}
              </p>

              <h4 style={{ marginBottom: 4 }}>Paid from</h4>
              <PurchaseBySource report={report.data} />

              {zReport.data && (
                <>
                  <h4 style={{ marginBottom: 4 }}>Cash drawer</h4>
                  <div className="total-line">
                    <span>Expected cash (from sales)</span>
                    <Money minor={zReport.data.expectedCashMinor} />
                  </div>
                  <div className="total-line">
                    <span>Less: purchases from drawer</span>
                    <Money minor={report.data.drawerTotalMinor} />
                  </div>
                  <div className="total-line grand">
                    <span>Remaining in drawer</span>
                    <Money minor={sub(zReport.data.expectedCashMinor, report.data.drawerTotalMinor)} />
                  </div>
                  <p className="muted" style={{ marginTop: 0 }}>
                    For viewing only — the expected cash and the shift’s variance are unchanged.
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* The scope picker and the individual rows. */}
      {scope.element}
      <ErrorBanner error={report.error} />
      {report.data && report.data.purchases.length === 0 && (
        <div className="card">
          <h3 style={{ margin: 0 }}>Purchases — {scope.label}</h3>
          <p className="muted">No purchases recorded yet.</p>
        </div>
      )}
      {report.data && report.data.purchases.length > 0 && <PurchasesList report={report.data} scopeLabel={scope.label} />}
    </div>
  );
}

/** The flat purchase list for the scope in view, newest first. */
function PurchasesList({ report, scopeLabel }: { report: PurchaseReport; scopeLabel: string }): JSX.Element {
  return (
    <div className="col">
      <div className="row" style={{ alignItems: 'baseline' }}>
        <h3 style={{ margin: 0, flex: 1 }}>Purchases — {scopeLabel}</h3>
        <strong>
          <Money minor={report.totalMinor} />
        </strong>
      </div>
      <div className="card col">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th>Paid from</th>
                <th className="num">Amount</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {report.purchases.map((purchase) => (
                <PurchaseRow key={purchase.id} purchase={purchase} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function PurchaseRow({ purchase }: { purchase: Purchase }): JSX.Element {
  const voidPurchase = useVoidPurchase();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');

  // What was bought: ingredient lines, then any non-stock lines, then the
  // free-form description (historic purchases) — whatever the row has.
  const stockText = purchase.stockLines.map((line) => `${line.ingredientName} ${formatGrams(line.grams)}`);
  const otherText = purchase.otherLines.map((line) => line.description);
  const whatLines = [...stockText, ...otherText];

  return (
    <tr>
      <td>{new Date(purchase.createdAt).toLocaleString()}</td>
      <td>
        {whatLines.length > 0 ? whatLines.join(', ') : purchase.description ?? <span className="muted">—</span>}
        {purchase.categoryName && <div className="muted line-modifiers">{purchase.categoryName}{purchase.partnerName ? ` · ${purchase.partnerName}` : ''}</div>}
        {purchase.note && <div className="muted line-modifiers">{purchase.note}</div>}
      </td>
      <td>{purchase.sourceName ?? <span className="muted">—</span>}</td>
      <td className="num">
        <Money minor={purchase.amountMinor} />
      </td>
      <td>
        {voiding ? (
          <div className="col" style={{ gap: 4 }}>
            <input autoFocus placeholder="Reason" value={reason} onChange={(event) => setReason(event.target.value)} />
            <ErrorBanner error={voidPurchase.error} />
            <div className="row">
              <button
                className="ghost"
                disabled={!reason.trim() || voidPurchase.isPending}
                onClick={() => voidPurchase.mutate({ id: purchase.id, reason: reason.trim() }, { onSuccess: () => setVoiding(false) })}
              >
                Confirm void
              </button>
              <button className="ghost" onClick={() => setVoiding(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button className="ghost" onClick={() => setVoiding(true)}>
            Void
          </button>
        )}
      </td>
    </tr>
  );
}
