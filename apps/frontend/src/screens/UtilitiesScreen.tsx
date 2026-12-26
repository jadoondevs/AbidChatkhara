import { paisa, type Paisa } from '@pos/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCreateUtilityBill, usePurchaseSources, useUtilityReport, useUtilityTypes, useVoidUtilityBill } from '../api/hooks.js';
import type { UtilityBill, UtilityReport } from '../api/types.js';
import { ErrorBanner, Loading, Money, MoneyInput } from '../components/ui.tsx';

/** Local YYYY-MM for the current month, and YYYY-MM-DD for today — the
 * restaurant's own calendar, never the UTC one. */
function localMonth(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}
function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The monthly utility-bill ledger — electricity, gas, rent, internet and
 * the rest of the overheads, recorded against the month each bill is for. A
 * pure record, like Purchases and Salaries: nothing here touches sales, the
 * drawer, or the Z-report. Scoped by MONTH, not by shift.
 *
 * Renders no page title of its own — the Expenses hub that hosts it
 * provides the heading and the tab bar.
 */
export function UtilitiesScreen(): JSX.Element {
  const types = useUtilityTypes();
  const sources = usePurchaseSources();
  const create = useCreateUtilityBill();

  const thisMonth = localMonth(new Date());
  const [viewMonth, setViewMonth] = useState(thisMonth);

  const [typeId, setTypeId] = useState<number | ''>('');
  const [sourceId, setSourceId] = useState<number | ''>('');
  const [amountMinor, setAmountMinor] = useState<Paisa>(paisa(0));
  const [amountValid, setAmountValid] = useState(true);
  const [billingMonth, setBillingMonth] = useState(thisMonth);
  const [paidOn, setPaidOn] = useState(localDay(new Date()));
  const [note, setNote] = useState('');

  // Pre-select the first paid-from source, without fighting a deliberate pick.
  useEffect(() => {
    if (sourceId === '' && (sources.data?.length ?? 0) > 0) setSourceId(sources.data![0]!.id);
  }, [sources.data, sourceId]);

  // The report for the month on screen, plus an all-months one for the
  // history panel (every month's total).
  const report = useUtilityReport({ month: viewMonth });
  const history = useUtilityReport({});

  const canCreate = typeId !== '' && amountMinor > 0 && amountValid && /^\d{4}-\d{2}$/.test(billingMonth) && /^\d{4}-\d{2}-\d{2}$/.test(paidOn);

  const submit = () => {
    if (!canCreate || create.isPending) return;
    create.mutate(
      {
        typeId: Number(typeId),
        amountMinor,
        billingMonth,
        paidOn,
        ...(sourceId !== '' ? { sourceId: Number(sourceId) } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      {
        onSuccess: () => {
          // Keep the month and source — bills come in a batch — but clear
          // the type, amount and note for the next one.
          setTypeId('');
          setAmountMinor(paisa(0));
          setNote('');
        },
      },
    );
  };

  const noTypes = !types.isLoading && (types.data ?? []).length === 0;

  return (
    <div className="col">
      <p className="muted" style={{ marginTop: 0 }}>
        The overheads you pay each month — recorded against the month the bill is <em>for</em>. A record only; nothing here is taken off your
        sales, the drawer, or the Z-report.
      </p>

      <ErrorBanner error={create.error} />

      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', alignItems: 'start' }}>
        {/* Entry form */}
        <div className="card col">
          <h3 style={{ margin: 0 }}>Record a bill</h3>

          {noTypes && (
            <p className="muted">
              No bill types yet. Add them (Electricity, Gas, …) under <Link to="/config/utility-types">Setup → Bill types</Link> first.
            </p>
          )}

          <div>
            <label htmlFor="utility-type">Bill type</label>
            <select id="utility-type" value={typeId} onChange={(event) => setTypeId(event.target.value === '' ? '' : Number(event.target.value))}>
              <option value="">Select a type…</option>
              {types.data?.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="utility-month">Bill is for (month)</label>
            <input id="utility-month" type="month" value={billingMonth} onChange={(event) => setBillingMonth(event.target.value)} />
          </div>

          <div>
            <label htmlFor="utility-amount">Amount (Rs)</label>
            <MoneyInput id="utility-amount" valueMinor={amountMinor} onChange={setAmountMinor} onValidityChange={setAmountValid} />
          </div>

          <div>
            <label htmlFor="utility-paid-on">Paid on</label>
            <input id="utility-paid-on" type="date" value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />
          </div>

          <div>
            <label htmlFor="utility-source">Paid from</label>
            <select id="utility-source" value={sourceId} onChange={(event) => setSourceId(event.target.value === '' ? '' : Number(event.target.value))}>
              <option value="">Select a source…</option>
              {sources.data?.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="utility-note">Note (optional)</label>
            <input id="utility-note" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>

          <button className="primary big" disabled={!canCreate || create.isPending} onClick={submit}>
            {create.isPending ? 'Saving…' : 'Record bill'}
          </button>
        </div>

        {/* The month on screen, with its totals */}
        <div className="card col">
          <div className="row" style={{ alignItems: 'baseline' }}>
            <h3 style={{ margin: 0, flex: 1 }}>Month</h3>
            <input type="month" value={viewMonth} onChange={(event) => setViewMonth(event.target.value)} />
          </div>
          {report.isLoading && <Loading />}
          <ErrorBanner error={report.error} />
          {report.data && (
            <>
              <div className="total-line grand">
                <span>Total this month</span>
                <Money minor={report.data.totalMinor} />
              </div>
              <p className="muted" style={{ marginTop: 0 }}>
                {report.data.count} {report.data.count === 1 ? 'bill' : 'bills'} for {viewMonth}
              </p>
              {report.data.byType.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.data.byType.map((line) => (
                      <tr key={line.id}>
                        <td>{line.name}</td>
                        <td className="num">
                          <Money minor={line.totalMinor} />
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

      {/* The bills for the month on screen */}
      {report.data && report.data.bills.length === 0 && (
        <div className="card">
          <h3 style={{ margin: 0 }}>Bills for {viewMonth}</h3>
          <p className="muted">No bills recorded for this month.</p>
        </div>
      )}
      {report.data && report.data.bills.length > 0 && <UtilityBillList bills={report.data.bills} month={viewMonth} />}

      {/* The monthly history — every month's total, newest first */}
      {history.data && history.data.byMonth.length > 0 && <MonthlyHistory report={history.data} onPick={setViewMonth} />}
    </div>
  );
}

function UtilityBillList({ bills, month }: { bills: UtilityBill[]; month: string }): JSX.Element {
  return (
    <div className="col">
      <h3 style={{ margin: 0 }}>Bills for {month}</h3>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Type</th>
              <th>Paid on</th>
              <th>Paid from</th>
              <th>Note</th>
              <th className="num">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {bills.map((bill) => (
              <UtilityBillRow key={bill.id} bill={bill} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function UtilityBillRow({ bill }: { bill: UtilityBill }): JSX.Element {
  const voidBill = useVoidUtilityBill();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');

  return (
    <tr>
      <td>{bill.typeName}</td>
      <td>{bill.paidOn}</td>
      <td>{bill.sourceName ?? <span className="muted">—</span>}</td>
      <td>{bill.note ?? <span className="muted">—</span>}</td>
      <td className="num">
        <Money minor={bill.amountMinor} />
      </td>
      <td>
        {voiding ? (
          <div className="col" style={{ gap: 4 }}>
            <input autoFocus placeholder="Reason" value={reason} onChange={(event) => setReason(event.target.value)} />
            <ErrorBanner error={voidBill.error} />
            <div className="row">
              <button
                className="ghost"
                disabled={!reason.trim() || voidBill.isPending}
                onClick={() => voidBill.mutate({ id: bill.id, reason: reason.trim() }, { onSuccess: () => setVoiding(false) })}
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

/** Each month's total, newest first — the record of monthly expense the
 * whole feature is for. Clicking a month shows it above. */
function MonthlyHistory({ report, onPick }: { report: UtilityReport; onPick: (month: string) => void }): JSX.Element {
  return (
    <div className="card col">
      <h3 style={{ margin: 0 }}>Monthly history</h3>
      <table>
        <thead>
          <tr>
            <th>Month</th>
            <th className="num">Bills</th>
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {report.byMonth.map((line) => (
            <tr key={line.name}>
              <td>
                <button className="ghost" style={{ padding: 0 }} onClick={() => onPick(line.name)}>
                  {line.name}
                </button>
              </td>
              <td className="num muted">{line.count}</td>
              <td className="num">
                <Money minor={line.totalMinor} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="grand">
            <td>
              <strong>All months</strong>
            </td>
            <td className="num">
              <strong>{report.count}</strong>
            </td>
            <td className="num">
              <strong>
                <Money minor={report.totalMinor} />
              </strong>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
