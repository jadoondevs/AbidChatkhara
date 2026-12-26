import { paisa, type Paisa } from '@pos/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCreateSalaryPayment, useOpenShift, usePurchaseSources, useSalaryReport, useVoidSalaryPayment, useWorkers } from '../api/hooks.js';
import type { SalaryPayment, SalaryReport } from '../api/types.js';
import { ErrorBanner, Loading, Money, MoneyInput } from '../components/ui.tsx';

/** Local calendar day as YYYY-MM-DD — the day the restaurant is having,
 * never the UTC day. */
function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The daily staff-wage ledger — who was paid, how much, and where the
 * money came from. A pure record, exactly like Purchases: nothing here is
 * subtracted from sales, the cash drawer, or the Z-report. Scoped to the
 * open shift when there is one, else today's date.
 *
 * It renders no page title of its own — the Expenses hub that hosts it
 * provides the heading and the tab bar.
 */
export function SalariesScreen(): JSX.Element {
  const openShift = useOpenShift();
  const workers = useWorkers();
  const sources = usePurchaseSources();
  const create = useCreateSalaryPayment();

  const [workerId, setWorkerId] = useState<number | ''>('');
  const [sourceId, setSourceId] = useState<number | ''>('');
  const [amountMinor, setAmountMinor] = useState<Paisa>(paisa(0));
  const [amountValid, setAmountValid] = useState(true);
  const [amountTouched, setAmountTouched] = useState(false);
  const [note, setNote] = useState('');

  // Pre-select the first paid-from source (owners put Cash drawer first),
  // without fighting a deliberate pick.
  useEffect(() => {
    if (sourceId === '' && (sources.data?.length ?? 0) > 0) setSourceId(sources.data![0]!.id);
  }, [sources.data, sourceId]);

  // Picking a worker pre-fills the amount from their standing daily rate,
  // but only while the cashier hasn't typed an amount themselves — a
  // half-day or advance must never be overwritten.
  const chosenWorker = workers.data?.find((w) => w.id === workerId);
  useEffect(() => {
    if (!amountTouched && chosenWorker) setAmountMinor(chosenWorker.dailyRateMinor);
  }, [chosenWorker, amountTouched]);

  const today = localDay(new Date());
  const scope = openShift.data ? { shiftId: openShift.data.id } : { date: today };
  const report = useSalaryReport(scope);

  const canCreate = workerId !== '' && amountMinor > 0 && amountValid;

  const submit = () => {
    if (!canCreate || create.isPending) return;
    create.mutate(
      {
        workerId: Number(workerId),
        amountMinor,
        ...(sourceId !== '' ? { sourceId: Number(sourceId) } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      {
        onSuccess: () => {
          // Keep the source — payouts come in a run — but clear worker,
          // amount and note for the next entry.
          setWorkerId('');
          setAmountMinor(paisa(0));
          setAmountTouched(false);
          setNote('');
        },
      },
    );
  };

  const noWorkers = !workers.isLoading && (workers.data ?? []).length === 0;

  return (
    <div className="col">
      <p className="muted" style={{ marginTop: 0 }}>
        {openShift.data ? (
          <>
            Recording to the open shift <strong>#{openShift.data.id}</strong>.
          </>
        ) : (
          <>No shift open — wages are recorded under today’s date.</>
        )}{' '}
        A record only — nothing here is taken off your sales, the drawer, or the Z-report.
      </p>

      <ErrorBanner error={create.error} />

      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', alignItems: 'start' }}>
        {/* Entry form */}
        <div className="card col">
          <h3 style={{ margin: 0 }}>Pay a worker</h3>

          {noWorkers && (
            <p className="muted">
              No workers yet. Add them under <Link to="/config/workers">Setup → Workers</Link> first.
            </p>
          )}

          <div>
            <label htmlFor="salary-worker">Worker</label>
            <select
              id="salary-worker"
              value={workerId}
              onChange={(event) => {
                setWorkerId(event.target.value === '' ? '' : Number(event.target.value));
                // A fresh worker pick re-enables the rate pre-fill.
                setAmountTouched(false);
              }}
            >
              <option value="">Select a worker…</option>
              {workers.data?.map((worker) => (
                <option key={worker.id} value={worker.id}>
                  {worker.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="salary-source">Paid from</label>
            <select id="salary-source" value={sourceId} onChange={(event) => setSourceId(event.target.value === '' ? '' : Number(event.target.value))}>
              <option value="">Select a source…</option>
              {sources.data?.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="salary-amount">Amount (Rs)</label>
            <MoneyInput
              id="salary-amount"
              valueMinor={amountMinor}
              onChange={(value) => {
                setAmountTouched(true);
                setAmountMinor(value);
              }}
              onValidityChange={setAmountValid}
            />
            {chosenWorker && !amountTouched && <p className="muted field-hint">Pre-filled from {chosenWorker.name}’s daily rate — change it for a half-day.</p>}
          </div>

          <div>
            <label htmlFor="salary-note">Note (optional)</label>
            <input id="salary-note" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>

          <button className="primary big" disabled={!canCreate || create.isPending} onClick={submit}>
            {create.isPending ? 'Saving…' : 'Record payment'}
          </button>
        </div>

        {/* Running totals for the scope shown */}
        <div className="card col">
          <h3 style={{ margin: 0 }}>{openShift.data ? `This shift (#${openShift.data.id})` : 'Today'}</h3>
          {report.isLoading && <Loading />}
          <ErrorBanner error={report.error} />
          {report.data && (
            <>
              <div className="total-line grand">
                <span>Total wages</span>
                <Money minor={report.data.totalMinor} />
              </div>
              <p className="muted" style={{ marginTop: 0 }}>
                {report.data.count} {report.data.count === 1 ? 'payment' : 'payments'}
              </p>

              <SalaryTotals report={report.data} />
            </>
          )}
        </div>
      </div>

      {/* The individual rows */}
      {report.data && report.data.payments.length === 0 && (
        <div className="card">
          <h3 style={{ margin: 0 }}>Wages {openShift.data ? 'this shift' : 'today'}</h3>
          <p className="muted">No wages recorded yet.</p>
        </div>
      )}
      {report.data && report.data.payments.length > 0 && <SalaryList report={report.data} openShift={openShift.data !== null && openShift.data !== undefined} />}
    </div>
  );
}

/** By-worker totals with a collective footer, then by-source — the same
 * shape the purchases summary uses, so Expenses reads consistently. */
function SalaryTotals({ report }: { report: SalaryReport }): JSX.Element {
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>Worker</th>
            <th className="num">Payments</th>
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {report.byWorker.map((line) => (
            <tr key={line.id}>
              <td>{line.name}</td>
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
              <strong>Total</strong>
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

      <h4 style={{ marginBottom: 4 }}>Paid from</h4>
      <table>
        <tbody>
          {report.bySource.map((line) => (
            <tr key={line.id}>
              <td>{line.name}</td>
              <td className="num">
                <Money minor={line.totalMinor} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function SalaryList({ report, openShift }: { report: SalaryReport; openShift: boolean }): JSX.Element {
  return (
    <div className="col">
      <h3 style={{ margin: 0 }}>Wages {openShift ? 'this shift' : 'today'}</h3>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Worker</th>
              <th>Paid from</th>
              <th>Note</th>
              <th className="num">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {report.payments.map((payment) => (
              <SalaryRow key={payment.id} payment={payment} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SalaryRow({ payment }: { payment: SalaryPayment }): JSX.Element {
  const voidPayment = useVoidSalaryPayment();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');

  return (
    <tr>
      <td>{new Date(payment.createdAt).toLocaleString()}</td>
      <td>{payment.workerName}</td>
      <td>{payment.sourceName ?? <span className="muted">—</span>}</td>
      <td>{payment.note ?? <span className="muted">—</span>}</td>
      <td className="num">
        <Money minor={payment.amountMinor} />
      </td>
      <td>
        {voiding ? (
          <div className="col" style={{ gap: 4 }}>
            <input autoFocus placeholder="Reason" value={reason} onChange={(event) => setReason(event.target.value)} />
            <ErrorBanner error={voidPayment.error} />
            <div className="row">
              <button
                className="ghost"
                disabled={!reason.trim() || voidPayment.isPending}
                onClick={() => voidPayment.mutate({ id: payment.id, reason: reason.trim() }, { onSuccess: () => setVoiding(false) })}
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
